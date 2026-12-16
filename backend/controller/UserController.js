const { User } = require('../models');
const { hashPassword, verifyPassword, needsRehash } = require('../utils/password');
const { signUserToken, loginCookie, logoutCookie } = require('../utils/auth');

// 비밀번호는 bcrypt 해시로 저장한다 (utils/password.js).
// 아직 로그인 토큰이 없어서 서버는 "누가 보낸 요청인지" 모른다. 그래서 정보를 바꿀 때는 지금 비밀번호로 본인 확인을 한다.

const signup = async (req, res) => {
  try {
    const { email, name, password } = req.body;
    if (isValidEmail(email) == false) {
      return res.status(400).json({ message: '이메일 양식이 틀립니다.' });
    }
    if (typeof password !== 'string' || password === '') {
      return res.status(400).json({ message: '비밀번호를 입력해주세요.' });
    }
    const user = await User.findOne({
      where: { email: email },
      attributes: ['id'],
    });
    if (user !== null) {
      return res.status(400).json({ message: '회원가입에 실패하였습니다.' });
    }
    // 예전에는 만든 행을 통째로 console.log 해서 평문 비밀번호가 로그에 남았다.
    await User.create({ name, email, password: await hashPassword(password) });
    return res.status(201).json({ message: '회원가입 성공' });
  } catch (error) {
    return sendServerError(error, res);
  }
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({
      where: { email: email },
      attributes: ['id', 'password'],
    });
    if (user === null) {
      return res.status(404).json({ message: '존재하지 않는 메일입니다.' });
    }
    if (!(await verifyPassword(password, user.password))) {
      return res.status(401).json({ message: '비밀번호가 틀렸습니다.' });
    }
    if (needsRehash(user.password)) {
      // 예전에 평문으로 저장된 비밀번호 → 맞는 비밀번호를 받은 지금 해시로 바꿔 둔다.
      // 저장이 실패해도 로그인은 성공시킨다 (다음 로그인 때 다시 시도).
      try {
        await user.update({ password: await hashPassword(password) });
      } catch (error) {
        console.error('[USER] 비밀번호 해시 저장 실패 userId=%s %s', user.id, error?.message);
      }
    }
    // 로그인 쿠키(토큰). Lambda(handler.js)만 setCookie 를 준다 — 로컬 Express 서버는 권한 검사가 없어 건너뛴다.
    if (typeof res.setCookie === 'function') res.setCookie(loginCookie(signUserToken(user.id)));
    return res.status(200).json({ id: user.id });
  } catch (error) {
    return sendServerError(error, res);
  }
};

// 쿠키는 화면 스크립트가 못 지우므로(HttpOnly) 서버가 지우라고 알려 준다.
const logout = (req, res) => {
  if (typeof res.setCookie === 'function') res.setCookie(logoutCookie());
  return res.status(200).json({ message: '로그아웃되었습니다.' });
};

const isEmailRepeated = async (req, res) => {
  try {
    const userEmail = req.params.email;
    const user = await User.findOne({
      where: {
        email: userEmail,
      },
      attributes: ['email'],
    });
    if (user === null) {
      res.status(200).json({ email: userEmail, exists: false });
    } else {
      res.status(200).json({ email: userEmail, exists: true });
    }
  } catch (error) {
    sendServerError(error, res);
  }
};

// PATCH /api/users/:id  body: { currentPassword, name?, password? }
// 이름·비밀번호 바꾸기. 지금 비밀번호가 맞을 때만 바꾼다.
// (예전에는 body 의 userId 만 보고 아무 사용자의 비밀번호나 바꿀 수 있었다.)
const updateProfile = async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const { name, password, currentPassword } = req.body || {};
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ message: '잘못된 사용자 번호입니다.' });
    }
    if (name === undefined && password === undefined) {
      return res.status(400).json({ message: '변경할 내용이 없습니다.' });
    }
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '' || name.trim().length > 20)) {
      return res.status(400).json({ message: '이름은 1~20자로 입력해주세요.' });
    }
    if (password !== undefined && (typeof password !== 'string' || password === '')) {
      return res.status(400).json({ message: '새 비밀번호를 입력해주세요.' });
    }
    if (typeof currentPassword !== 'string' || currentPassword === '') {
      return res.status(400).json({ message: '현재 비밀번호를 입력해주세요.' });
    }

    const user = await User.findByPk(userId, { attributes: ['id', 'password'] });
    if (!user) {
      return res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
    }
    if (!(await verifyPassword(currentPassword, user.password))) {
      return res.status(401).json({ message: '현재 비밀번호가 틀렸습니다.' });
    }

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (password !== undefined) updates.password = await hashPassword(password);
    else if (needsRehash(user.password)) updates.password = await hashPassword(currentPassword);
    await user.update(updates);

    return res.status(200).json({ message: '수정이 완료되었습니다.' });
  } catch (error) {
    return sendServerError(error, res);
  }
};

const getMyInfo = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, { attributes: ['name', 'email'] });
    if (!user) {
      return res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
    }
    // 비밀번호는 돌려주지 않는다 (예전에는 평문 비밀번호를 그대로 돌려줬다).
    return res.status(200).json({ name: user.name, email: user.email });
  } catch (error) {
    return sendServerError(error, res);
  }
};

function sendServerError(error, res) {
  // Sequelize 에러 객체를 통째로 찍으면 쿼리 값(parameters: 이메일, 비밀번호 해시 등)까지 로그에 남는다.
  // 에러 이름·메시지·호출 위치(stack)만 남긴다.
  console.error('[USER]', error?.stack || String(error));
  res.status(500).send('Internal Server Error');
}

function isValidEmail(email) {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

module.exports = { signup, login, logout, isEmailRepeated, updateProfile, getMyInfo };
