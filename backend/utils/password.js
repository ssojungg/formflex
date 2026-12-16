// 비밀번호 해시 도우미
//
// 예전에는 비밀번호를 평문 그대로 저장하고 `===` 로 비교했다.
// 이제는 bcrypt 해시로 저장한다. bcryptjs(순수 JS)를 쓰는 이유:
//   - Node 22 에서 네이티브 bcrypt 와 속도가 거의 같다 (cost 10 한 번에 약 62ms, 2026-12-08 M2 Pro 측정)
//   - 네이티브 빌드가 없어서 Mac 에서 묶어 Lambda(Linux)에 올려도 문제가 없다
//
// 아직 평문으로 남아 있는 행(예전 가입자)은 verifyPassword 가 평문으로 비교해 주고,
// 로그인에 성공하면 UserController 가 needsRehash 를 보고 해시로 바꿔 저장한다.
// 운영 DB 의 평문을 한꺼번에 바꾸는 SQL: migrations/2026-12-08-hash-plaintext-passwords.sql
//   (pgcrypto 가 만드는 $2a$ 해시도 그대로 검증된다. 반드시 이 코드가 배포된 뒤에 실행)
//
// bcrypt 는 앞 72바이트까지만 쓴다 (한글은 약 24자). 그보다 긴 비밀번호도 에러 없이 잘려서 처리된다.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// OWASP 최소 권장값. pgcrypto gen_salt('bf', 10) 과 같다.
// 올리면 더 안전하지만 1 올릴 때마다 로그인·회원가입의 CPU 시간이 2배가 된다 (API Lambda 512MB).
const COST = 10;
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

const isHashed = (stored) => typeof stored === 'string' && BCRYPT_HASH.test(stored);

const hashPassword = (plain) => bcrypt.hash(plain, COST);

async function verifyPassword(plain, stored) {
  if (typeof plain !== 'string' || typeof stored !== 'string') return false;
  if (isHashed(stored)) return bcrypt.compare(plain, stored);
  // 예전 평문 행. 길이가 다르면 timingSafeEqual 이 에러를 내므로 먼저 거른다.
  const a = Buffer.from(plain);
  const b = Buffer.from(stored);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 평문이거나 지금보다 낮은 cost 로 만든 해시면 다시 해시해서 저장해야 한다.
const needsRehash = (stored) => !isHashed(stored) || bcrypt.getRounds(stored) < COST;

module.exports = { hashPassword, verifyPassword, needsRehash, isHashed };
