/**
 * DUEL ARENA 전역 설정 파일
 *
 * [초보자 안내]
 * Supabase 대시보드 > Project Settings > API 에서 복사한
 * Project URL 과 anon public 키를 아래 따옴표 안에 그대로 붙여넣으세요.
 * (절대 service_role 키는 넣지 마세요! anon 키만 사용합니다.)
 */
export const CONFIG = {
  APP_NAME: '듀얼 아레나',

  // ▼ 여기 두 줄만 본인의 Supabase 프로젝트 값으로 교체하면 온라인 멀티플레이가 즉시 켜집니다.
  SUPABASE_URL: 'YOUR_SUPABASE_URL',
  SUPABASE_ANON_KEY: 'YOUR_SUPABASE_ANON_KEY',

  // 헷갈리는 글자(0, O, 1, I)를 제외한 5자리 방 코드 문자셋
  ROOM_CODE_CHARS: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  ROOM_CODE_LENGTH: 5,

  // 네트워크 / 방 정책 상수
  MAX_PLAYERS: 2,
  RECONNECT_GRACE_MS: 30_000, // 접속 끊김 시 30초 재접속 유예
  STALE_ROOM_MS: 10 * 60_000, // 10분 미접속 방 자동 정리 기준
  PING_INTERVAL_MS: 3_000, // 3초마다 핑(지연 시간) 측정
};

/**
 * Supabase 키가 실제 값으로 설정되었는지 검사합니다.
 */
export function isSupabaseConfigured() {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = CONFIG;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
  if (SUPABASE_URL.includes('YOUR_SUPABASE_URL')) return false;
  if (SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_ANON_KEY')) return false;
  return SUPABASE_URL.startsWith('https://');
}
