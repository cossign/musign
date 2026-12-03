#!/usr/bin/env node
const crypto = require('crypto');
const { hashPassword } = require('../lib/security');

// 헷갈리는 문자(0/O/1/l/I) 제외
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const PW_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PW_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const PW_DIGIT = '23456789';
const PW_SYMBOL = '!@#$%^&*-_+=';
const PW_ALL = PW_UPPER + PW_LOWER + PW_DIGIT + PW_SYMBOL;

function randomChar(charset) {
  return charset[crypto.randomInt(0, charset.length)];
}

function generateUserId() {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += randomChar(ID_CHARS);
  }
  return `ms_${suffix}`;
}

function generateStrongPassword(length = 16) {
  // 대문자·소문자·숫자·특수문자 최소 2개씩 보장 후 Fisher-Yates 셔플
  const chars = [
    randomChar(PW_UPPER),
    randomChar(PW_UPPER),
    randomChar(PW_LOWER),
    randomChar(PW_LOWER),
    randomChar(PW_DIGIT),
    randomChar(PW_DIGIT),
    randomChar(PW_SYMBOL),
    randomChar(PW_SYMBOL),
  ];
  while (chars.length < length) {
    chars.push(randomChar(PW_ALL));
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const args = process.argv.slice(2);
const addMode = args[0] === '--add';
const labels = addMode ? args.slice(1) : args;
const targetLabels = labels.length > 0 ? labels : ['본인'];

const usersJson = {};
const invites = [];

for (const label of targetLabels) {
  const uid = generateUserId();
  const password = generateStrongPassword(16);
  const hash = hashPassword(password);

  usersJson[uid] = { hash, ver: 1, label };
  invites.push({ label, uid, password });
}

console.log('\n============================================================');
console.log('🔐 1. Vercel 환경변수 등록용 (외부 유출 및 Git 커밋 절대 금지)');
console.log('============================================================\n');

if (!addMode) {
  const authSecret = crypto.randomBytes(32).toString('hex');
  console.log(`AUTH_SECRET=${authSecret}\n`);
  console.log(`AUTH_USERS_JSON=${JSON.stringify(usersJson)}\n`);
} else {
  console.log('※ 기존 AUTH_USERS_JSON 안에 아래 항목만 추가하세요:\n');
  const inner = Object.entries(usersJson)
    .map(([k, v]) => `"${k}":${JSON.stringify(v)}`)
    .join(',\n');
  console.log(inner + '\n');
}

console.log('============================================================');
console.log('✉️  2. 가족/지인 전달용 초대장 (복붙용)');
console.log('============================================================\n');

for (const inv of invites) {
  console.log(`[${inv.label}]`);
  console.log(`아이디: ${inv.uid}`);
  console.log(`비밀번호: ${inv.password}`);
  console.log('------------------------------------------------------------');
}