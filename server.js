const express = require('express');
const axios = require('axios');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(cors());

const DATA_FILE = path.join(__dirname, 'data.json');

// డేటా లోడ్ & సేవ్ చేయడానికి హెల్పర్ ఫంక్షన్స్
function loadData() {
    if (!fs.existsSync(DATA_FILE)) {
        const initialData = {
            accounts: [],
            rules: [
                {
                    id: 1,
                    platform: 'instagram',
                    accountLabel: 'Any Instagram Account',
                    accessToken: '',
                    keyword: 'link',
                    message: 'హాయ్! మీరు అడిగిన లింక్ ఇక్కడ ఉంది: https://yourwebsite.com'
                }
            ]
        };
        fs.writeFileSync(DATA_FILE, JSON.stringify(initialData, null, 2));
        return initialData;
    }
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// అన్ని రూల్స్ పొందడానికి
app.get('/api/rules', (req, res) => {
    const db = loadData();
    res.json(db.rules);
});

// కొత్త రూల్ (Instagram లేదా YouTube) యాడ్ చేయడానికి
app.post('/api/rules', (req, res) => {
    const { platform, accountLabel, accessToken, keyword, message } = req.body;
    if (!platform || !keyword || !message) {
        return res.status(400).json({ error: 'Platform, keyword, and message are required' });
    }

    const db = loadData();
    const newRule = {
        id: Date.now(),
        platform: platform.toLowerCase(), // 'instagram' or 'youtube'
        accountLabel: (accountLabel || `${platform} Account`).trim(),
        accessToken: (accessToken || '').trim(),
        keyword: keyword.toLowerCase().trim(),
        message: message.trim()
    };

    db.rules.push(newRule);
    saveData(db);
    res.json(newRule);
});

// రూల్ డిలీట్ చేయడానికి
app.delete('/api/rules/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const db = loadData();
    db.rules = db.rules.filter(rule => rule.id !== id);
    saveData(db);
    res.json({ success: true });
});

// Meta Webhook Verification
app.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === process.env.VERIFY_TOKEN) {
        console.log('Webhook Verified Successfully!');
        res.status(200).send(challenge);
    } else {
        res.sendStatus(403);
    }
});

// Instagram నుండి వచ్చే కామెంట్ ఈవెంట్స్
app.post('/webhook', async (req, res) => {
    const body = req.body;
    const db = loadData();

    if (body.object === 'instagram') {
        for (const entry of body.entry || []) {
            const igAccountId = entry.id;
            for (const change of entry.changes || []) {
                if (change.field === 'comments') {
                    const commentText = (change.value.text || '').toLowerCase();
                    const commentId = change.value.id;

                    // ఆ అకౌంట్‌కి లేదా ఏ Instagram అకౌంట్‌కైనా మ్యాచ్ అయ్యే రూల్ వెతకడం
                    const matchedRule = db.rules.find(rule =>
                        rule.platform === 'instagram' &&
                        commentText.includes(rule.keyword) &&
                        (!rule.accountLabel || rule.accountLabel === 'Any Instagram Account' || rule.accountLabel === igAccountId || rule.accessToken)
                    );

                    if (matchedRule && matchedRule.accessToken) {
                        await sendInstagramReply(commentId, matchedRule.message, matchedRule.accessToken);
                    }
                }
            }
        }
        res.status(200).send('EVENT_RECEIVED');
    } else {
        res.sendStatus(404);
    }
});

async function sendInstagramReply(commentId, messageText, token) {
    try {
        const url = `https://graph.facebook.com/v19.0/me/messages?access_token=${token}`;
        await axios.post(url, {
            recipient: { comment_id: commentId },
            message: { text: messageText }
        });
        console.log('Instagram DM Sent!');
    } catch (error) {
        console.error('Instagram Error:', error.response ? error.response.data : error.message);
    }
}

// YouTube కామెంట్స్ కి ఆటో రిప్లై పంపే Endpoint (Video ID + OAuth Access Token తో)
app.post('/api/youtube/auto-reply', async (req, res) => {
    const { videoId, accessToken } = req.body;
    if (!videoId || !accessToken) {
        return res.status(400).json({ error: 'videoId and accessToken are required' });
    }

    const db = loadData();
    const ytRules = db.rules.filter(r => r.platform === 'youtube');

    try {
        const threadsRes = await axios.get('https://www.googleapis.com/youtube/v3/commentThreads', {
            params: {
                part: 'snippet',
                videoId: videoId,
                maxResults: 25
            },
            headers: { Authorization: `Bearer ${accessToken}` }
        });

        let repliedCount = 0;

        for (const item of threadsRes.data.items || []) {
            const topComment = item.snippet.topLevelComment;
            const commentId = topComment.id;
            const commentText = (topComment.snippet.textDisplay || '').toLowerCase();

            const matchedRule = ytRules.find(rule => commentText.includes(rule.keyword));
            if (matchedRule) {
                await axios.post(
                    'https://www.googleapis.com/youtube/v3/comments?part=snippet',
                    {
                        snippet: {
                            parentId: commentId,
                            textOriginal: matchedRule.message
                        }
                    },
                    {
                        headers: {
                            Authorization: `Bearer ${accessToken}`,
                            'Content-Type': 'application/json'
                        }
                    }
                );
                repliedCount++;
            }
        }

        res.json({ success: true, repliedCount });
    } catch (error) {
        res.status(500).json({
            error: 'YouTube auto-reply failed',
            details: error.response ? error.response.data : error.message
        });
    }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Unified Automation Server running on http://localhost:${PORT}`));