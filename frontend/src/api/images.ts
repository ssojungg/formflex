import { api } from '../queryClient';

// 설문 사진 올리기 (2026-12-09)
// 서버에서 5분짜리 업로드 주소를 받아 S3 에 바로 올리고, 설문에 저장할 짧은 주소(/api/images/…)를 돌려준다.
// 화면 코드에는 AWS 키가 없다. 사진을 글자(data URL)로 바꿔 저장하면 500자 칸을 넘어 설문 저장이 실패했다.
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export class ImageUploadError extends Error {}

interface ImageUploadUrl {
  uploadUrl: string;
  imageUrl: string;
}

export const uploadImage = async (file: File): Promise<string> => {
  if (!IMAGE_TYPES.includes(file.type)) throw new ImageUploadError('PNG, JPG, GIF, WEBP 사진만 올릴 수 있어요.');
  if (file.size > MAX_IMAGE_BYTES) throw new ImageUploadError('사진은 5MB 이하만 올릴 수 있어요.');

  const { data } = await api.post<ImageUploadUrl>('/images/upload-url', { contentType: file.type, size: file.size });
  // S3 로는 쿠키 없이 보낸다 (서명된 주소 자체가 허락). 종류·크기가 서명과 다르면 S3 가 거절한다
  const res = await fetch(data.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!res.ok) throw new ImageUploadError('사진을 올리지 못했어요. 다시 시도해 주세요.');
  return data.imageUrl;
};

// 사용자에게 보여 줄 문구: 우리가 만든 안내 → 서버 안내(로그인 필요 등) → 기본 문구
export const imageUploadErrorMessage = (error: unknown): string => {
  if (error instanceof ImageUploadError) return error.message;
  const serverMessage = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof serverMessage === 'string' && serverMessage
    ? serverMessage
    : '사진을 올리지 못했어요. 다시 시도해 주세요.';
};
