import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { Composio } from '@composio/core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createStore, seedPlan } from './contentCalendar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEDULE_FILE = path.join(__dirname, 'scheduled_posts.json');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Helper to load/save scheduled posts
const loadScheduledPosts = () => {
  try {
    if (fs.existsSync(SCHEDULE_FILE)) {
      const data = fs.readFileSync(SCHEDULE_FILE, 'utf8');
      return JSON.parse(data);
    }
  } catch (err) {
    console.error('Error loading scheduled posts:', err);
  }
  return [];
};

const saveScheduledPosts = (posts) => {
  try {
    fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(posts, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving scheduled posts:', err);
  }
};

// Helper to get Composio client with the key from headers or env
const getComposioClient = (req) => {
  const apiKey = req.headers['x-composio-key'] || process.env.COMPOSIO_API_KEY;
  if (!apiKey) {
    throw new Error('Composio API Key is missing. Please configure it in Settings.');
  }
  return new Composio({ apiKey });
};

// Helper to publish to Instagram
const publishToInstagram = async (client, mediaUrl, caption) => {
  const isVideo = mediaUrl.toLowerCase().match(/\.(mp4|mov|avi|webm|mkv)/);
  const args = { caption };
  if (isVideo) {
    args.video_url = mediaUrl;
    args.media_type = 'REELS';
  } else {
    args.image_url = mediaUrl;
  }

  // 1. Create media container
  const containerRes = await client.tools.execute('INSTAGRAM_CREATE_MEDIA_CONTAINER', {
    userId: 'default',
    dangerouslySkipVersionCheck: true,
    arguments: args
  });

  if (!containerRes || !containerRes.data) {
    throw new Error('Failed to create media container in Composio.');
  }

  const containerId = containerRes.data.id || containerRes.data.creation_id || containerRes.id || containerRes.creation_id;
  if (!containerId) {
    throw new Error('No container ID returned from media container creation.');
  }

  // 2. Publish post
  const publishRes = await client.tools.execute('INSTAGRAM_CREATE_POST', {
    userId: 'default',
    dangerouslySkipVersionCheck: true,
    arguments: {
      creation_id: containerId
    }
  });

  if (!publishRes || !publishRes.data) {
    throw new Error('Failed to publish post in Composio.');
  }

  return publishRes.data.id || publishRes.id || 'success';
};

// ----------------------------------------------------
// 1. SOCIAL INTEGRATIONS (COMPOSIO OAUTH)
// ----------------------------------------------------

// Initiate Instagram OAuth Connection
app.post('/api/instagram/connect', async (req, res) => {
  try {
    const client = getComposioClient(req);
    const session = await client.create('default');
    const connection = await session.authorize('instagram');
    
    res.json({
      success: true,
      redirectUrl: connection.redirectUrl,
      id: connection.id,
      status: connection.status
    });
  } catch (error) {
    console.error('Error initiating Instagram connection:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

// Check Instagram connection status and fetch profile
app.get('/api/instagram/status', async (req, res) => {
  try {
    const client = getComposioClient(req);
    const response = await client.connectedAccounts.list({ userId: 'default' });
    const accounts = response.items || [];
    
    const instagramAccounts = accounts.filter(acc => 
      acc.app?.toLowerCase() === 'instagram' || 
      acc.appName?.toLowerCase() === 'instagram' ||
      acc.toolkitSlug?.toLowerCase() === 'instagram' ||
      (typeof acc.toolkit === 'string' ? acc.toolkit.toLowerCase() === 'instagram' : acc.toolkit?.slug?.toLowerCase() === 'instagram')
    );
    
    const activeAccount = instagramAccounts.find(acc => acc.status === 'ACTIVE' || acc.status === 'active');
    
    if (activeAccount) {
      let userInfo = { username: 'Instagram Business User', profile_picture_url: null };
      try {
        const response = await client.tools.execute('INSTAGRAM_GET_USER_INFO', {
          userId: 'default',
          dangerouslySkipVersionCheck: true,
          arguments: {}
        });
        if (response && response.data) {
          userInfo = response.data;
        }
      } catch (err) {
        console.warn('Could not fetch active user details from Instagram API:', err.message);
      }
      
      return res.json({
        connected: true,
        account: activeAccount,
        userInfo
      });
    }
    
    res.json({ connected: false });
  } catch (error) {
    console.error('Error fetching Instagram connection status:', error);
    res.status(400).json({ connected: false, error: error.message });
  }
});

// Retrieve recent media posts and metrics
app.get('/api/instagram/media', async (req, res) => {
  try {
    const client = getComposioClient(req);
    const response = await client.tools.execute('INSTAGRAM_GET_IG_USER_MEDIA', {
      userId: 'default',
      dangerouslySkipVersionCheck: true,
      arguments: { limit: 10 }
    });

    if (!response || !response.data) {
      throw new Error('No data received from Instagram toolkit.');
    }

    res.json({ success: true, media: response.data });
  } catch (error) {
    console.error('Error fetching Instagram media:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

// Disconnect Instagram Account
app.post('/api/instagram/disconnect', async (req, res) => {
  try {
    const client = getComposioClient(req);
    const response = await client.connectedAccounts.list({ userId: 'default' });
    const accounts = response.items || [];
    const instagramAccounts = accounts.filter(acc => 
      acc.app?.toLowerCase() === 'instagram' || 
      acc.appName?.toLowerCase() === 'instagram' ||
      acc.toolkitSlug?.toLowerCase() === 'instagram' ||
      (typeof acc.toolkit === 'string' ? acc.toolkit.toLowerCase() === 'instagram' : acc.toolkit?.slug?.toLowerCase() === 'instagram')
    );
    for (const acc of instagramAccounts) {
      await client.connectedAccounts.delete(acc.id);
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Error disconnecting Instagram:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

// Instant Publish Route
app.post('/api/instagram/publish', async (req, res) => {
  const { mediaUrl, caption } = req.body;
  if (!mediaUrl) {
    return res.status(400).json({ success: false, error: 'Media URL is required.' });
  }

  try {
    const client = getComposioClient(req);
    const postId = await publishToInstagram(client, mediaUrl, caption);
    res.json({ success: true, postId });
  } catch (error) {
    console.error('Error publishing to Instagram:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ----------------------------------------------------
// 2. SCHEDULER & QUEUE MANAGEMENT
// ----------------------------------------------------

app.get('/api/posts/scheduled', (req, res) => {
  const posts = loadScheduledPosts().map(({ apiKey, ...post }) => post);
  res.json({ success: true, posts });
});

app.post('/api/posts/schedule', (req, res) => {
  const { mediaUrl, caption, scheduledAt } = req.body;
  if (!mediaUrl || !scheduledAt) {
    return res.status(400).json({ success: false, error: 'Media URL and Scheduled Time are required.' });
  }

  const apiKey = req.headers['x-composio-key'] || process.env.COMPOSIO_API_KEY;
  const posts = loadScheduledPosts();
  const newPost = {
    id: `sched_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
    mediaUrl,
    caption: caption || '',
    scheduledAt,
    status: 'PENDING', // PENDING, PUBLISHING, PUBLISHED, FAILED
    error: null,
    createdAt: new Date().toISOString(),
    apiKey
  };

  posts.push(newPost);
  saveScheduledPosts(posts);
  const { apiKey: _key, ...safePost } = newPost;
  res.json({ success: true, post: safePost });
});

app.delete('/api/posts/schedule/:id', (req, res) => {
  const { id } = req.params;
  let posts = loadScheduledPosts();
  const index = posts.findIndex(p => p.id === id);

  if (index === -1) {
    return res.status(404).json({ success: false, error: 'Scheduled post not found.' });
  }

  if (posts[index].status === 'PUBLISHING') {
    return res.status(400).json({ success: false, error: 'Cannot delete a post currently being published.' });
  }

  posts.splice(index, 1);
  saveScheduledPosts(posts);
  res.json({ success: true });
});


// ----------------------------------------------------
// 2b. CONTENT CALENDAR + DRAFT APPROVAL (no external APIs)
// Operator drafts -> owner approves/rejects -> only approved can schedule.
// ----------------------------------------------------
const contentStore = createStore(path.join(__dirname, 'content_calendar.json'));
const reply = (res, result, okStatus = 200) =>
  result.errors
    ? res.status(result.status || 400).json({ success: false, errors: result.errors })
    : res.status(okStatus).json({ success: true, item: result.item });

app.get('/api/content', (req, res) => res.json({
  success: true,
  items: contentStore.list({ status: req.query.status, clientName: req.query.clientName }),
  summary: contentStore.summary(),
}));
app.get('/api/content/calendar', (req, res) => res.json({ success: true, days: contentStore.calendar() }));
app.post('/api/content', (req, res) => reply(res, contentStore.create(req.body, req.body?.actor), 201));
app.post('/api/content/seed-plan', (req, res) => {
  const plan = seedPlan(req.body || {});
  const created = plan.map((draft) => contentStore.create(draft, req.body?.actor));
  const failed = created.filter((r) => r.errors);
  if (failed.length) return res.status(400).json({ success: false, errors: failed.flatMap((r) => r.errors) });
  res.status(201).json({ success: true, items: created.map((r) => r.item) });
});
app.patch('/api/content/:id', (req, res) => reply(res, contentStore.update(req.params.id, req.body, req.body?.actor)));
app.post('/api/content/:id/transition', (req, res) =>
  reply(res, contentStore.transition(req.params.id, req.body?.action, req.body || {})));

// ----------------------------------------------------
// 3. INSTAGRAM INSIGHTS (REAL DATA)
// ----------------------------------------------------

// Fetch real Instagram media and compute engagement analytics
app.get('/api/instagram/insights', async (req, res) => {
  try {
    const client = getComposioClient(req);

    // 1. Fetch user info (for follower count)
    let followers = 0;
    let username = '';
    try {
      const userRes = await client.tools.execute('INSTAGRAM_GET_USER_INFO', {
        userId: 'default',
        dangerouslySkipVersionCheck: true,
        arguments: {}
      });
      if (userRes && userRes.data) {
        followers = userRes.data.followers_count || userRes.data.followersCount || 0;
        username = userRes.data.username || '';
      }
    } catch (e) {
      console.warn('Could not fetch Instagram user info:', e.message);
    }

    // 2. Fetch recent media posts
    let mediaPosts = [];
    try {
      const mediaRes = await client.tools.execute('INSTAGRAM_GET_IG_USER_MEDIA', {
        userId: 'default',
        dangerouslySkipVersionCheck: true,
        arguments: { limit: 20 }
      });
      if (mediaRes && mediaRes.data) {
        const raw = mediaRes.data;
        mediaPosts = Array.isArray(raw) ? raw : (raw.data || raw.items || []);
      }
    } catch (e) {
      console.warn('Could not fetch Instagram media:', e.message);
    }

    // 3. Compute aggregated stats from posts
    let totalLikes = 0;
    let totalComments = 0;
    const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const weeklyBuckets = { Sun: 0, Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0 };
    const weeklyCounts = { Sun: 0, Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0 };

    // Only include posts from the last 30 days for weekly calc
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const enrichedPosts = mediaPosts.map(post => {
      const likes = post.like_count || post.likeCount || 0;
      const comments = post.comments_count || post.commentsCount || 0;
      totalLikes += likes;
      totalComments += comments;

      // Group by day-of-week for bar chart (last 30 days)
      const ts = post.timestamp || post.created_time;
      if (ts) {
        const postDate = new Date(ts);
        if (postDate >= thirtyDaysAgo) {
          const dayName = dayLabels[postDate.getDay()];
          weeklyBuckets[dayName] += (likes + comments);
          weeklyCounts[dayName]++;
        }
      }

      return {
        id: post.id,
        caption: post.caption || '',
        media_type: post.media_type || 'IMAGE',
        thumbnail_url: post.thumbnail_url || post.media_url || post.image_url || null,
        media_url: post.media_url || post.image_url || null,
        permalink: post.permalink || null,
        timestamp: post.timestamp || post.created_time || null,
        like_count: likes,
        comments_count: comments,
        engagement: likes + comments
      };
    });

    // 4. Build weekly bar chart data (avg engagement per day)
    const weeklyEngagement = dayLabels.map(day => ({
      label: day,
      value: weeklyCounts[day] > 0
        ? Math.round(weeklyBuckets[day] / weeklyCounts[day])
        : 0,
      rawTotal: weeklyBuckets[day],
      postCount: weeklyCounts[day]
    }));

    // Normalize values to 0-100 scale for bar heights
    const maxVal = Math.max(...weeklyEngagement.map(d => d.value), 1);
    const weeklyEngagementNormalized = weeklyEngagement.map(d => ({
      ...d,
      normalizedValue: Math.round((d.value / maxVal) * 100),
      displayValue: d.value > 1000 ? `${(d.value / 1000).toFixed(1)}k` : `${d.value}`
    }));

    // 5. Top 3 posts by engagement
    const topPosts = [...enrichedPosts]
      .sort((a, b) => b.engagement - a.engagement)
      .slice(0, 3)
      .map(p => ({
        ...p,
        caption: p.caption ? p.caption.substring(0, 120) + (p.caption.length > 120 ? '…' : '') : ''
      }));

    // 6. Compute engagement rate
    const engagementRate = followers > 0 && mediaPosts.length > 0
      ? parseFloat(((totalLikes + totalComments) / (followers * mediaPosts.length) * 100).toFixed(2))
      : 0;

    res.json({
      success: true,
      username,
      followers,
      totalLikes,
      totalComments,
      engagementRate,
      postCount: mediaPosts.length,
      weeklyEngagement: weeklyEngagementNormalized,
      topPosts,
      recentPosts: enrichedPosts.slice(0, 9) // for the grid
    });

  } catch (error) {
    console.error('Error fetching Instagram insights:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

// ----------------------------------------------------
// 4. MOCK DATA SEEDING (FOR SAAS CHARTS & PLATFORMS)
// ----------------------------------------------------

app.get('/api/dashboard/metrics', async (req, res) => {
  // Try to enrich with real Instagram data if Composio key is provided
  let realInstagramData = null;
  const composioKey = req.headers['x-composio-key'] || process.env.COMPOSIO_API_KEY;

  if (composioKey) {
    try {
      const client = new Composio({ apiKey: composioKey });

      // Fetch user info
      const userRes = await client.tools.execute('INSTAGRAM_GET_USER_INFO', {
        userId: 'default',
        dangerouslySkipVersionCheck: true,
        arguments: {}
      });

      if (userRes && userRes.data) {
        const uData = userRes.data;
        realInstagramData = {
          followers: uData.followers_count || uData.followersCount || null,
          username: uData.username || null
        };
      }
    } catch (e) {
      // Not connected or error — fall through to mock data
      console.log('No real Instagram data available, using mock:', e.message);
    }
  }

  // Return rich mock history metrics across Instagram, X, Facebook, LinkedIn
  const generateHistory = (baseVal, variance, count = 30) => {
    return Array.from({ length: count }, (_, idx) => {
      const date = new Date();
      date.setDate(date.getDate() - (count - idx));
      const value = baseVal + Math.floor((Math.random() - 0.5) * variance);
      return { date: date.toISOString().split('T')[0], value };
    });
  };

  res.json({
    success: true,
    isLiveData: !!realInstagramData,
    platforms: {
      instagram: {
        followers: realInstagramData?.followers ?? 12540,
        followersHistory: generateHistory(realInstagramData?.followers ?? 12500, 200),
        reach: 48900,
        reachHistory: generateHistory(1500, 400),
        engagementRate: 4.8,
        engagementHistory: generateHistory(500, 150)
      },
      linkedin: {
        followers: 8930,
        followersHistory: generateHistory(8800, 150),
        reach: 32400,
        reachHistory: generateHistory(1000, 300),
        engagementRate: 6.2,
        engagementHistory: generateHistory(400, 120)
      },
      facebook: {
        followers: 24500,
        followersHistory: generateHistory(24400, 100),
        reach: 12100,
        reachHistory: generateHistory(400, 100),
        engagementRate: 1.5,
        engagementHistory: generateHistory(100, 40)
      },
      x: {
        followers: 4320,
        followersHistory: generateHistory(4280, 80),
        reach: 18900,
        reachHistory: generateHistory(600, 200),
        engagementRate: 3.1,
        engagementHistory: generateHistory(200, 70)
      }
    },
    topPerforming: [
      {
        id: "mock_p1",
        platform: "instagram",
        caption: "Switching from VS Code to Neovim completely boosted my focus. Here are 3 plugins I recommend. #coding #productivity",
        likes: 1420,
        comments: 89,
        engagement: 1509,
        retentionRate: "78%",
        mediaType: "VIDEO"
      },
      {
        id: "mock_p2",
        platform: "linkedin",
        caption: "Why scaling a local AI team is better than outsourcing. We reduced token dependencies by 85%. Here's our workflow.",
        likes: 872,
        comments: 112,
        engagement: 984,
        retentionRate: "92%",
        mediaType: "IMAGE"
      },
      {
        id: "mock_p3",
        platform: "x",
        caption: "OpenAI is overpriced. You should run your llama3.1 models locally. Here's a 30 second setup guide using Ollama.",
        likes: 642,
        comments: 73,
        engagement: 715,
        retentionRate: "81%",
        mediaType: "IMAGE"
      }
    ],
    growthScore: 84,
    growthOpportunities: [
      { id: "o1", title: "Video Reach Surge", description: "Video content has 198% higher reach on Instagram. Convert top LinkedIn text posts into Reels." },
      { id: "o2", title: "Posting Window Gap", description: "Engagement peaks on Wednesdays at 5PM. Schedule your next script for this slot." },
      { id: "o3", title: "LinkedIn Hook Optimization", description: "Shorter hooks on LinkedIn are getting clicked 3x more. Shorten your intro text." }
    ]
  });
});

// ----------------------------------------------------
// 5. MULTI-AGENT ORCHESTRATION ROUTES
// ----------------------------------------------------


// Helper calling local Ollama chat API
const callOllamaAgent = async (ollamaUrl, model, systemMessage, userPrompt) => {
  const response = await fetch(`${ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model,
      messages: [
        { role: 'system', content: systemMessage },
        { role: 'user', content: userPrompt }
      ],
      stream: false
    })
  });

  if (!response.ok) {
    throw new Error(`Ollama server returned status ${response.status}`);
  }

  const data = await response.json();
  return data.message?.content || 'No response generated.';
};

// A. Audit Agent
app.post('/api/agent/audit', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { onboarding } = req.body;

  const systemMessage = "You are the GrowthOS Audit Agent. Your job is to conduct comprehensive social audits on brands. Speak as a premium, data-driven strategist. Use clean solid Markdown.";
  const prompt = `
Conduct a thorough Social Audit for the following brand details:
Brand Name: ${onboarding.businessName}
Target Audience: ${onboarding.targetAudience}
Primary Goals: ${onboarding.businessGoals}
Brand Voice: ${onboarding.brandVoice}
Competitors: ${onboarding.competitors}

Please structure your report in clean Markdown (use NO color gradients, only clear typography and headers):
1. **Overall Health Score**: Output a Health Score out of 100 with a 1-sentence justification.
2. **Core Strengths**: 3 strengths based on their voice and goals.
3. **Core Weaknesses**: 3 structural gaps in their approach.
4. **Consistency Assessment**: Recommendations on frequency per platform (X, Instagram, LinkedIn).
5. **Competitor Comparison**: Highlight how to build gaps in their competitors' positions.
`;

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// B. Strategy Agent
app.post('/api/agent/strategy', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { onboarding } = req.body;

  const systemMessage = "You are the GrowthOS Strategy Agent. You generate actionable, premium social strategies. Respond ONLY in Markdown.";
  const prompt = `
Create an executive Social Growth Strategy for:
Brand Name: ${onboarding.businessName}
Industry: ${onboarding.industry}
Target Audience: ${onboarding.targetAudience}
Brand Voice: ${onboarding.brandVoice}

Structure the output with:
1. **Content Pillars**: Define 3 core pillars with weighting percentages (e.g. Pillar A: 40%).
2. **Audience Segments**: Identify 3 specific personas within their target audience.
3. **Monthly & Quarterly Objectives**: Actionable, numeric targets.
4. **Growth Roadmap**: Step-by-step growth phases (Month 1, Month 2, Month 3).
5. **Engagement & Community Guidelines**: Specific instructions for replying to comments and building connections.
`;

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// C. Content Agent (Studio Generation)
app.post('/api/agent/content', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { format, topic, tone, duration } = req.body;

  const systemMessage = "You are the GrowthOS Content Agent. You draft viral Reel scripts, carousels, and stories. Use clear tabular structures for video storyboard scenes.";
  
  let prompt = '';
  if (format.toLowerCase().includes('reel') || format.toLowerCase().includes('video')) {
    prompt = `
Draft a comprehensive script for an Instagram Reel / Video.
Topic: ${topic}
Tone: ${tone}
Duration: ${duration}

Output in structured Markdown:
1. **3 Hook Alternatives** (Curiosity, Contrarian, Action)
2. **Audio & Pacing Guidelines**
3. **Scene-by-Scene Storyboard** (Provide a markdown table with columns: Scene, Action/Visual, Spoken Dialogue, Timing)
4. **Instagram Caption Draft & Hashtags**
`;
  } else {
    prompt = `
Draft a comprehensive design layout and text copy for a Carousel Post.
Topic: ${topic}
Tone: ${tone}

Output in structured Markdown:
1. **Slide Breakdown**: Show text, visual ideas, and directions for 5 slides (Slide 1 to 5).
2. **Caption Draft & Hashtags**
3. **Call to Action (CTA) Suggestions**
`;
  }

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// D. Competitor Agent
app.post('/api/agent/competitor', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { competitors, brandGoals } = req.body;

  const systemMessage = "You are the GrowthOS Competitor Intelligence Agent. You perform market scans and SWOT breakdowns. Respond ONLY in Markdown.";
  const prompt = `
Perform a Competitor & Market gap analysis.
Competitors to Track: ${competitors}
My Brand Goals: ${brandGoals}

Structure in Markdown:
1. **Competitor Matrix**: Audit their general frequency, strength, and content themes.
2. **SWOT Framework**:
   - Strengths of competitors
   - Weaknesses we can exploit
   - Market Opportunities
   - Threat vectors (what they dominate)
3. **Trending Content Formats**: Identify what styles are currently driving views in this industry segment.
`;

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// E. Advisor Agent (Chat workspace grounded in analytics context)
app.post('/api/agent/advisor', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { message, history, contextData } = req.body;

  const systemMessage = `You are the GrowthOS AI Advisor, a world-class social media growth consultant.
You have access to the user's workspace performance metrics and data.
Use the following context to answer the user's questions. Always refer to specific metrics from the context rather than giving generic social media tips.
Use solid, clear Markdown styling (no gradients, simple bold lists).

WORKSPACE CONTEXT METRICS:
${JSON.stringify(contextData, null, 2)}`;

  // Convert history array to Ollama prompt
  const userPrompt = `
Conversation History:
${history.map(h => `${h.sender.toUpperCase()}: ${h.message}`).join('\n')}

USER QUESTION: ${message}
`;

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, userPrompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// F. Analytics Explanation Agent
app.post('/api/copilot/explain-metrics', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { metrics, platform } = req.body;

  const systemMessage = "You are the GrowthOS Analytics Agent. You explain WHY metrics changed using actual numbers. Keep it brief, precise, and professional. Use Markdown.";
  const prompt = `
Explain the recent performance variance for our ${platform} workspace:
Metrics: ${JSON.stringify(metrics, null, 2)}

Provide a 3-bullet explanation detailing:
- The likely root cause (frequency shift, hook failure, trending theme alignment).
- Engagement impact.
- An immediate next action.
`;

  try {
    const analysis = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    res.json({ success: true, analysis });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// G. Onboarding Persona Suggester
app.post('/api/onboarding/suggest-personas', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { industry } = req.body;

  const systemMessage = "You are a target audience persona tag generator. Return ONLY a valid JSON string array (e.g. [\"Tech founders\", \"Indie hackers\"]). No markdown, no conversation, no explanation.";
  const prompt = `Suggest 6 short, distinct target audience persona tags (2-4 words each) for a business operating in this industry niche: "${industry}". Output ONLY a raw JSON array of strings.`;

  try {
    const raw = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    let cleanStr = raw.trim();
    if (cleanStr.startsWith('```')) {
      cleanStr = cleanStr.replace(/^```(json)?/, '').replace(/```$/, '').trim();
    }
    const tags = JSON.parse(cleanStr);
    res.json({ success: true, tags });
  } catch (error) {
    console.error('Persona suggest failed:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// H. Onboarding Goal Suggester
app.post('/api/onboarding/suggest-goals', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || 'http://localhost:11434';
  const ollamaModel = req.headers['x-ollama-model'] || 'llama3.1';
  const { businessName, industry } = req.body;

  const systemMessage = "You are a business goals generator. Return ONLY a valid JSON string array of short goals (e.g. [\"Scale Instagram reach\", \"Drive product sign-ups\"]). No markdown, no conversation, no explanation.";
  const prompt = `Suggest 4 realistic growth goals (5-10 words each) for the business named "${businessName}" operating in this industry: "${industry}". Output ONLY a raw JSON array of strings.`;

  try {
    const raw = await callOllamaAgent(ollamaUrl, ollamaModel, systemMessage, prompt);
    let cleanStr = raw.trim();
    if (cleanStr.startsWith('```')) {
      cleanStr = cleanStr.replace(/^```(json)?/, '').replace(/```$/, '').trim();
    }
    const goals = JSON.parse(cleanStr);
    res.json({ success: true, goals });
  } catch (error) {
    console.error('Goals suggest failed:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// A. Check local Ollama status
app.get('/api/ollama/status', async (req, res) => {
  const ollamaUrl = req.headers['x-ollama-url'] || process.env.OLLAMA_URL || 'http://localhost:11434';
  try {
    const response = await fetch(`${ollamaUrl}/api/tags`);
    if (response.ok) {
      return res.json({ connected: true });
    }
    res.json({ connected: false });
  } catch (err) {
    res.json({ connected: false, error: err.message });
  }
});

// ----------------------------------------------------
// 5. SCHEDULER DAEMON (runs every 60s)
// ----------------------------------------------------
setInterval(async () => {
  const posts = loadScheduledPosts();
  const now = new Date();
  let updated = false;

  for (const post of posts) {
    if (post.status === 'PENDING' && new Date(post.scheduledAt) <= now) {
      post.status = 'PUBLISHING';
      updated = true;
      saveScheduledPosts(posts);

      (async () => {
        try {
          const apiKey = post.apiKey || process.env.COMPOSIO_API_KEY;
          if (!apiKey) {
            throw new Error('Composio API Key is missing. Background schedule failed.');
          }
          const client = new Composio({ apiKey });
          const postId = await publishToInstagram(client, post.mediaUrl, post.caption);
          
          const currentPosts = loadScheduledPosts();
          const target = currentPosts.find(p => p.id === post.id);
          if (target) {
            target.status = 'PUBLISHED';
            target.postId = postId;
            target.error = null;
            saveScheduledPosts(currentPosts);
          }
        } catch (err) {
          console.error(`Failed background publish for post ${post.id}:`, err);
          const currentPosts = loadScheduledPosts();
          const target = currentPosts.find(p => p.id === post.id);
          if (target) {
            target.status = 'FAILED';
            target.error = err.message;
            saveScheduledPosts(currentPosts);
          }
        }
      })();
    }
  }
}, 60000);

// Start backend server
const PORT = process.env.PORT || 5001;
app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});
