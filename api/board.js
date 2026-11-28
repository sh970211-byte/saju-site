// Vercel Serverless Function: MZu 게시판 (질문 · 건의)
// 저장소: Upstash Redis (Vercel Marketplace). 환경변수: KV_REST_API_URL, KV_REST_API_TOKEN, ADMIN_KEY
const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ADMIN = process.env.ADMIN_KEY || '';

async function redis(cmds) {
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOK, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => x.result);
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const hashOld = (pw, salt) => crypto.createHash('sha256').update(salt + ':' + pw).digest('hex');
const hash = (pw, salt) => 's2:' + crypto.scryptSync(String(pw), String(salt), 32, { N: 8192, r: 8, p: 1 }).toString('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const checkPw = (pw, p) => !!pw && !!p.h && (String(p.h).startsWith('s2:') ? same(hash(pw, p.salt), p.h) : same(hashOld(pw, p.salt), p.h));
const ipOf = req => String(req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim() || 'x';
const ipHash = ip => crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
function isAdmin(k) {
  if (!ADMIN || !k) return false;
  const a = Buffer.from(String(k)), b = Buffer.from(ADMIN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 비속어 필터: 공백·특수문자를 지우고 검사해요 (시 발 / 시.발 같은 우회도 잡아요)
const BAD = ['씨발','시발','씨팔','시팔','씨바','씨빠','싯팔','쉬발','ㅅㅂ','ㅆㅂ','ㅂㅅ','ㅄ','병신','븅신','좆','존나','존니','지랄','ㅈㄹ','개새끼','개새기','개색기','개세끼','씹새','씹할','씹창','씹년','씹놈','엿먹','미친놈','미친년','미친새끼','닥쳐','느금','니애미','니미','창녀','썅','쌍년','쌍놈','염병','옘병','뒤져라','뒈져','죽어버','호로','한남충','김치녀','맘충','틀딱','일베','섹스','야동','fuck','shit','bitch','asshole','cunt','nigger','nigga','whore','slut'];
function isBad(s) {
  let t = String(s || '').toLowerCase().replace(/시발점|시발역|시발택시/g, '');
  t = t.replace(/[^가-힣ㄱ-ㅎa-z0-9]/g, '');
  return BAD.some(w => t.includes(w));
}
const pub = (p, full) => ({
  id: p.id, cat: p.cat, nick: p.nick, ts: p.ts, priv: !!p.priv,
  text: (!p.priv || full) ? p.text : '', locked: !!p.priv && !full,
  answer: (!p.priv || full) ? (p.answer || '') : (p.answer ? '__has__' : ''), at: p.at || 0
});

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!URL_ || !TOK) return res.status(503).json({ error: 'not_configured' });
  // 다른 사이트에서 몰래 호출하는 것을 막아요 (Origin이 있으면 우리 도메인이어야 해요)
  const org = req.headers.origin;
  if (org) { let oh = ''; try { oh = new URL(org).host; } catch (e) {} if (oh !== req.headers.host) return res.status(403).json({ error: 'origin' }); }
  if (Number(req.headers['content-length'] || 0) > 20000) return res.status(413).json({ error: 'big' });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  if (!b || typeof b !== 'object' || Array.isArray(b)) b = {};
  if (typeof b.a !== 'string') return res.status(400).json({ error: 'bad' });
  const ip = ipOf(req), ih = ipHash(ip);
  try {
    // 전체 요청 제한: 1분에 300번 (학원·학교처럼 한 와이파이를 같이 써도 넉넉해요)
    const g = (await redis([['INCR', 'g:' + ih], ['EXPIRE', 'g:' + ih, 60], ['GET', 'f:' + ih]]));
    if (g[0] > 300) return res.status(429).json({ error: 'rate' });
    // 비밀번호·관리자 키 추측 시도가 많으면 잠깐 막아요 (10분에 12번)
    if (Number(g[2]) >= 12) return res.status(429).json({ error: 'locked' });
    const fail = async () => { await redis([['INCR', 'f:' + ih], ['EXPIRE', 'f:' + ih, 600]]); };
    const admin = isAdmin(b.admin);
    if (b.admin && !admin) { await fail(); return b.a === 'admin' ? res.json({ ok: false }) : res.status(403).json({ error: 'admin' }); }
    if (b.a === 'admin') return res.json({ ok: admin });



    if (b.a === 'visit') {
      const d = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const dk = 'v:' + d;
      let r;
      const first = !!b.first;
      if (first) r = await redis([['INCR', dk], ['EXPIRE', dk, 60 * 60 * 24 * 3], ['INCR', 'v:total']]);
      else r = await redis([['GET', dk], ['GET', 'v:total']]);
      return res.json({ today: Number(r[0]) || 0, total: Number(first ? r[2] : r[1]) || 0 });
    }
    if (b.a === 'clist') {
      const rows = (await redis([['LRANGE', 'chat', 0, 199]]))[0] || [];
      let ms = rows.map(r => { try { return JSON.parse(r); } catch (e) { return null; } }).filter(Boolean);
      if (b.before) ms = ms.filter(m => m.ts < Number(b.before));
      const lim = Math.min(Math.max(parseInt(b.limit) || 30, 1), 50);
      const page = ms.slice(0, lim).map(m => ({ id: m.id, nick: m.nick, text: m.text, ts: m.ts, mz: !!m.mz }));
      return res.json({ msgs: page.reverse(), more: ms.length > lim });
    }
    if (b.a === 'cpost') {
      const nick = clean(b.nick, 16) || '익명';
      const text = clean(b.text, 200);
      if (text.length < 1) return res.status(400).json({ error: 'short' });
      if (!admin && (isBad(text) || isBad(nick))) return res.status(400).json({ error: 'bad' });
      if (!admin && /(https?:\/\/|www\.|\.com\b|\.kr\b|t\.me|open\.kakao)/i.test(text)) return res.status(400).json({ error: 'link' });
      if (!admin) {
        const bucket = 'rc:' + ih;
        const n = (await redis([['INCR', bucket], ['EXPIRE', bucket, 30]]))[0];
        if (n > 4) return res.status(429).json({ error: 'rate' });
      }
      const id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const m = { id, nick: admin ? 'MZu' : nick, text, ts: Date.now(), mz: admin };
      await redis([['LPUSH', 'chat', JSON.stringify(m)], ['LTRIM', 'chat', 0, 199]]);
      return res.json({ ok: true });
    }
    if (b.a === 'cdel') {
      if (!admin) return res.status(403).json({ error: 'admin' });
      const cid = clean(b.id, 30).replace(/[^a-z0-9]/gi, '');
      const rows = (await redis([['LRANGE', 'chat', 0, 199]]))[0] || [];
      const hit = rows.find(r => { try { return JSON.parse(r).id === cid; } catch (e) { return false; } });
      if (hit) await redis([['LREM', 'chat', 0, hit]]);
      return res.json({ ok: true });
    }

    if (b.a === 'list') {
      const lim = Math.min(Math.max(parseInt(b.limit) || 10, 1), 20);
      const ids = (await redis([['LRANGE', 'ids', 0, 499]]))[0] || [];
      let start = 0;
      if (b.after) { const k = ids.indexOf(String(b.after)); start = k >= 0 ? k + 1 : ids.length; }
      const page = ids.slice(start, start + lim);
      const more = start + lim < ids.length;
      if (!page.length) return res.json({ posts: [], more: false });
      const rows = await redis([['MGET'].concat(page.map(i => 'post:' + i))]);
      const posts = (rows[0] || []).map(s => { try { return JSON.parse(s); } catch (e) { return null; } }).filter(Boolean).map(p => pub(p, admin));
      return res.json({ posts, more, last: page[page.length - 1] });
    }

    if (b.a === 'post') {
      const cat = b.cat === 'req' ? 'req' : 'q';
      const nick = clean(b.nick, 20) || '익명';
      const text = clean(b.text, 600);
      const pw = clean(b.pw, 30);
      if (text.length < 5) return res.status(400).json({ error: 'short' });
      if (!admin && (isBad(text) || isBad(nick))) return res.status(400).json({ error: 'bad' });
      if (pw.length < 4) return res.status(400).json({ error: 'pw' });
      const bucket = 'rl:' + ih;
      const n = (await redis([['INCR', bucket], ['EXPIRE', bucket, 600]]))[0];
      if (n > 5) return res.status(429).json({ error: 'rate' });
      const salt = crypto.randomBytes(8).toString('hex');
      const id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      const p = { id, cat, nick, text, priv: !!b.priv, salt, h: hash(pw, salt), ts: Date.now(), answer: '', at: 0 };
      await redis([['SET', 'post:' + id, JSON.stringify(p)], ['LPUSH', 'ids', id]]);
      const old = (await redis([['LRANGE', 'ids', 500, -1]]))[0] || [];
      if (old.length) await redis(old.map(i => ['DEL', 'post:' + i]).concat([['LTRIM', 'ids', 0, 499]]));
      return res.json({ ok: true, id });
    }

    const id = clean(b.id, 30).replace(/[^a-z0-9]/gi, '');
    if (!id) return res.status(400).json({ error: 'id' });
    const raw = (await redis([['GET', 'post:' + id]]))[0];
    if (!raw) return res.status(404).json({ error: 'nf' });
    const p = JSON.parse(raw);
    const owner = checkPw(clean(b.pw, 30), p);

    if (b.a === 'open') {
      if (!admin && !owner) { await fail(); return res.status(403).json({ error: 'pw' }); }
      return res.json({ post: pub(p, true) });
    }
    if (b.a === 'answer') {
      if (!admin) return res.status(403).json({ error: 'admin' });
      p.answer = clean(b.text, 1500); p.at = Date.now();
      await redis([['SET', 'post:' + id, JSON.stringify(p)]]);
      return res.json({ ok: true });
    }
    if (b.a === 'del') {
      if (!admin && !owner) { await fail(); return res.status(403).json({ error: 'pw' }); }
      await redis([['DEL', 'post:' + id], ['LREM', 'ids', 0, id]]);
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: 'bad' });
  } catch (e) {
    return res.status(500).json({ error: 'server' });
  }
};
