// 설문 사진 올리기·보기 (2026-12-09)
// - 올리기: 로그인한 사람에게 S3 업로드 주소(presigned URL, 5분)를 준다. 화면은 AWS 키 없이 그 주소로 바로 올린다.
//   파일 종류·크기를 주소에 서명해 두어서, 다른 종류나 다른 크기로 올리면 S3 가 거절한다.
// - 저장: 설문에는 짧은 주소(/api/images/<이름>)만 저장한다. 예전 편집기는 사진을 글자(data URL)로 바꿔 넣어서
//   500자 칸을 넘고 설문 저장이 500 에러로 실패했다.
// - 보기: /api/images/<이름> 으로 오면 잠깐(1시간) 쓸 수 있는 S3 주소로 넘겨준다(302). 버킷은 비공개 그대로 둔다.
const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const EXT_TO_TYPE = Object.fromEntries(Object.entries(IMAGE_TYPES).map(([type, ext]) => [ext, type]));
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPLOAD_URL_SECONDS = 300;
const VIEW_URL_SECONDS = 3600;
// 넘겨준 주소(302)를 브라우저가 다시 쓰는 시간. S3 주소 유효 시간(1시간)보다 짧아야 만료된 주소를 쓰지 않는다
const VIEW_CACHE_SECONDS = 3000;
const KEY_PREFIX = 'images/';
const NAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;

const s3 = new S3Client({ region: process.env.AWS_S3_REGION || process.env.AWS_REGION });
// 사진 버킷: IMAGE_BUCKET 이 있으면 그것, 없으면 기존 앱 버킷(AWS_BUCKET)
const imageBucket = () => process.env.IMAGE_BUCKET || process.env.AWS_BUCKET;

// POST /api/images/upload-url  { contentType, size } → { uploadUrl, imageUrl }
async function createImageUploadUrl(req, res) {
  const { contentType, size } = req.body || {};
  const ext = IMAGE_TYPES[contentType];
  if (!ext) {
    return res.status(400).json({ message: 'PNG, JPG, GIF, WEBP 사진만 올릴 수 있어요.', code: 'BAD_IMAGE_TYPE' });
  }
  if (!Number.isInteger(size) || size <= 0 || size > MAX_IMAGE_BYTES) {
    return res.status(400).json({ message: '사진은 5MB 이하만 올릴 수 있어요.', code: 'BAD_IMAGE_SIZE' });
  }
  const name = `${crypto.randomUUID()}.${ext}`;
  const command = new PutObjectCommand({
    Bucket: imageBucket(),
    Key: KEY_PREFIX + name,
    ContentType: contentType,
    ContentLength: size,
  });
  // S3 서명 도구는 기본으로 Content-Type 을 서명에서 빼므로, 종류·크기를 직접 서명 대상에 넣는다
  const uploadUrl = await getSignedUrl(s3, command, {
    expiresIn: UPLOAD_URL_SECONDS,
    signableHeaders: new Set(['content-type', 'content-length']),
  });
  console.log(`[IMAGE] upload-url user=${req.user?.id} name=${name} type=${contentType} size=${size}`);
  return res.status(200).json({ uploadUrl, imageUrl: `/api/images/${name}`, expiresIn: UPLOAD_URL_SECONDS });
}

// GET /api/images/:name → 302 (잠깐 쓸 수 있는 S3 주소)
async function redirectToImage(req, res) {
  const { name } = req.params;
  if (!NAME_PATTERN.test(name)) {
    return res.status(404).json({ message: '사진을 찾을 수 없습니다.', code: 'NOT_FOUND' });
  }
  const command = new GetObjectCommand({
    Bucket: imageBucket(),
    Key: KEY_PREFIX + name,
    // 저장된 값과 상관없이 항상 사진 종류로 내보낸다 (다른 파일이 섞여도 화면 코드로 실행되지 않게)
    ResponseContentType: EXT_TO_TYPE[name.split('.').pop()],
    ResponseCacheControl: `public, max-age=${VIEW_CACHE_SECONDS}`,
  });
  const url = await getSignedUrl(s3, command, { expiresIn: VIEW_URL_SECONDS });
  return res.redirect(url, `public, max-age=${VIEW_CACHE_SECONDS}`);
}

module.exports = { createImageUploadUrl, redirectToImage, MAX_IMAGE_BYTES };
