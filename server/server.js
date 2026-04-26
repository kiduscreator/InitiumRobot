require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const fs = require('fs');
const crypto = require('crypto');
const axios = require('axios');

const app = express();
app.use(cors());
app.use(bodyParser.json());

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://yourdomain.com';
const DB_PATH = './db.json';

// Initialize DB
if (!fs.existsSync(DB_PATH)) {
  fs.writeFileSync(DB_PATH, JSON.stringify({ users: [], banned: [], counter: 0 }));
}

function readDB() {
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// Telegram initData verification
function verifyInitData(initData) {
  if (!initData) return false;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  params.delete('hash');
  const dataCheckArr = [];
  params.forEach((value, key) => dataCheckArr.push(`${key}=${value}`));
  dataCheckArr.sort();
  const dataCheckString = dataCheckArr.join('\n');
  const secretKey = crypto.createHash('sha256').update(BOT_TOKEN).digest();
  const hmac = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return hmac === hash;
}

function extractUser(initData) {
  const params = new URLSearchParams(initData);
  const userStr = params.get('user');
  if (!userStr) return null;
  try {
    return JSON.parse(userStr);
  } catch {
    return null;
  }
}

// Middleware to verify & extract user
function authMiddleware(req, res, next) {
  const initData = req.body.initData || req.query.initData;
  if (!verifyInitData(initData)) {
    return res.status(401).json({ error: 'Invalid initData' });
  }
  const user = extractUser(initData);
  if (!user) return res.status(400).json({ error: 'No user data' });
  req.user = user;
  next();
}

// ================== API Endpoints ==================

// Submit new entry
app.post('/api/submit', authMiddleware, (req, res) => {
  const user = req.user;
  const tgId = user.id.toString();
  const username = user.username || '';
  const { firstName, lastName, age, evmWallet, tonWallet, referrer } = req.body;

  if (!firstName || !lastName || !age || !evmWallet || !tonWallet) {
    return res.status(400).json({ error: 'All fields required' });
  }
  if (!/^\d+$/.test(age) || parseInt(age) < 1) return res.status(400).json({ error: 'Invalid age' });
  if (!/^0x[a-fA-F0-9]{40}$/.test(evmWallet)) return res.status(400).json({ error: 'Invalid EVM address' });

  const db = readDB();

  // Check banned
  if (db.banned.includes(tgId)) return res.status(403).json({ error: 'You are banned' });

  // Check duplicate
  const exists = db.users.find(u => u.tgId === tgId);
  if (exists) return res.status(409).json({ error: 'Already submitted' });

  db.counter++;
  const position = db.counter;

  const newUser = {
    position,
    tgId,
    username,
    name: `${firstName} ${lastName}`,
    age: parseInt(age),
    tonWallet,
    evmWallet,
    date: new Date().toISOString(),
    referrer: referrer || null
  };

  db.users.push(newUser);
  writeDB(db);

  // Notify admin
  const message =
    `🆕 New Early Entry #${position}\n` +
    `👤 Name: ${newUser.name}\n` +
    `🎂 Age: ${age}\n` +
    `🆔 TG: @${username || 'no'} (${tgId})\n` +
    `💎 TON: ${tonWallet.slice(0,6)}...${tonWallet.slice(-4)}\n` +
    `🔷 EVM: ${evmWallet.slice(0,6)}...${evmWallet.slice(-4)}\n` +
    `📅 ${new Date(newUser.date).toLocaleString()}`;

  const inlineKeyboard = {
    inline_keyboard: [
      [{ text: '💬 Message User', url: `https://t.me/${username}` }],
      [{ text: '🚫 Ban User', callback_data: `ban:${tgId}` }]
    ]
  };

  axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    chat_id: ADMIN_CHAT_ID,
    text: message,
    reply_markup: inlineKeyboard
  }).catch(err => console.error('Admin notify error:', err.response?.data));

  res.json({ success: true, position, tgId });
});

// Admin: get all users
app.post('/api/admin/users', authMiddleware, (req, res) => {
  if (req.user.id.toString() !== ADMIN_CHAT_ID) return res.status(403).json({ error: 'Not admin' });
  const db = readDB();
  res.json(db.users);
});

// Admin: ban user
app.post('/api/admin/ban', authMiddleware, (req, res) => {
  if (req.user.id.toString() !== ADMIN_CHAT_ID) return res.status(403).json({ error: 'Not admin' });
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'userId required' });
  const db = readDB();
  if (!db.banned.includes(userId.toString())) {
    db.banned.push(userId.toString());
    writeDB(db);
  }
  res.json({ success: true });
});

// ========== Telegram Webhook (handle /start and callbacks) ==========
app.post('/webhook', async (req, res) => {
  try {
    const body = req.body;

    // Handle callback (ban button)
    if (body.callback_query) {
      const cb = body.callback_query;
      const fromId = cb.from.id.toString();
      if (fromId !== ADMIN_CHAT_ID) {
        await axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
          callback_query_id: cb.id,
          text: 'Unauthorized'
        });
        return res.sendStatus(200);
      }
      const data = cb.data; // e.g., "ban:123456"
      if (data.startsWith('ban:')) {
        const targetId = data.split(':')[1];
        const db = readDB();
        if (!db.banned.includes(targetId)) {
          db.banned.push(targetId);
          writeDB(db);
        }
        // Answer callback & edit message
        await axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
          callback_query_id: cb.id,
          text: `User ${targetId} banned.`
        });
        await axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/editMessageReplyMarkup`, {
          chat_id: cb.message.chat.id,
          message_id: cb.message.message_id,
          reply_markup: { inline_keyboard: [] }
        });
      }
      return res.sendStatus(200);
    }

    // Handle /start with referral
    if (body.message && body.message.text) {
      const msg = body.message;
      const txt = msg.text;
      const chatId = msg.chat.id;
      if (txt.startsWith('/start')) {
        const parts = txt.split(' ');
        let refId = '';
        if (parts.length > 1) refId = parts[1];
        // Send Mini App button with referral
        const appUrl = `${FRONTEND_URL}/?ref=${refId}`;
        await axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
          chat_id: chatId,
          text: '🔥 Welcome to Initium – early access is now open.',
          reply_markup: {
            inline_keyboard: [[
              { text: '🚀 Open App', web_app: { url: appUrl } }
            ]]
          }
        });
      }
    }
    res.sendStatus(200);
  } catch (e) {
    console.error('Webhook error:', e);
    res.sendStatus(500);
  }
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Initium backend running on port ${PORT}`);
  // Set webhook automatically (do once)
  if (process.env.ENABLE_WEBHOOK === 'true') {
    const webhookUrl = `${FRONTEND_URL}/webhook`;
    axios.post(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, { url: webhookUrl })
      .then(() => console.log('Webhook set to', webhookUrl))
      .catch(err => console.error('Webhook setup error:', err.message));
  }
});