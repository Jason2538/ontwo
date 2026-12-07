/**
 * DUEL ARENA 전역 설정 파일
 *
 * [초보자 안내]
 * Supabase 대시보드 > Project Settings > API (또는 Data API / API Keys) 에서 복사한
 * Project URL (https://xxxxx.supabase.co) 과 anon public 키를 아래 따옴표 안에 붙여넣으세요.
 * (절대 service_role / secret 키는 넣지 마세요! 공개용 anon / publishable 키만 사용합니다.)
 */
export const CONFIG = {
  APP_NAME: '듀얼 아레나',

  // ▼ 본인의 Supabase 프로젝트 값 (공개용 publishable 키만 사용)
  SUPABASE_URL: 'https://ctwaowsjkhansgcarwhl.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_ukE7bL511eZD9Mjw7VE_Sg_BZW0rZO5',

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
 * 복사할 때 앞뒤 공백이나 끝 슬래시(/)가 딸려와도 자동으로 정리해 반환합니다.
 */
export function getNormalizedSupabaseConfig() {
  const url = String(CONFIG.SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = String(CONFIG.SUPABASE_ANON_KEY || '').trim();
  return { url, anonKey };
}

/**
 * Supabase 설정 상태를 점검하고, 흔한 입력 실수까지 구체적으로 알려줍니다.
 */
export function validateSupabaseConfig() {
  const { url, anonKey } = getNormalizedSupabaseConfig();

  if (!url || !anonKey || url.includes('YOUR_SUPABASE_URL') || anonKey.includes('YOUR_SUPABASE_ANON_KEY')) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'js/config.js에 Supabase URL과 키가 아직 입력되지 않았습니다.',
    };
  }

  if (url.includes('supabase.com/dashboard')) {
    return {
      ok: false,
      code: 'WRONG_DASHBOARD_URL',
      message:
        '대시보드 주소(supabase.com/dashboard/...)가 잘못 입력되었습니다. Project Settings > API의 Project URL(https://xxxx.supabase.co)을 넣어주세요.',
    };
  }

  if (!url.startsWith('https://') || !url.includes('.supabase.')) {
    return {
      ok: false,
      code: 'INVALID_URL',
      message:
        'SUPABASE_URL 형식이 올바르지 않습니다. https://xxxx.supabase.co 형태인지 확인해 주세요.',
    };
  }

  if (anonKey.startsWith('sb_secret_') || anonKey.includes('service_role')) {
    return {
      ok: false,
      code: 'SECRET_KEY_USED',
      message:
        '보안상 secret(service_role) 키는 브라우저에서 사용할 수 없습니다. anon(또는 publishable) 공개 키를 넣어주세요.',
    };
  }

  if (anonKey.length < 20) {
    return {
      ok: false,
      code: 'INVALID_KEY',
      message: 'SUPABASE_ANON_KEY가 너무 짧습니다. 키 전체를 빠짐없이 복사했는지 확인해 주세요.',
    };
  }

  return { ok: true, code: 'OK', url, anonKey, message: '정상 설정됨' };
}

export function isSupabaseConfigured() {
  return validateSupabaseConfig().ok;
}
