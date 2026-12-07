/**
 * 게임 플러그인 레지스트리
 *
 * [플러그인 규칙]
 * 2단계부터 js/games/ 폴더에 게임 파일 1개를 만들고 registerGame(plugin)을 호출하면
 * 로비 게임 그리드와 방 선택 목록에 자동으로 등록됩니다.
 *
 * 필수 필드:
 * - id, name, icon, category ('turn' | 'realtime' | 'reaction'), categoryLabel
 * - duration, description, controls
 * - networkType ('turn' | 'realtime' | 'commit-reveal')
 * - init(ctx), onRemoteEvent(event), start(), render(), destroy()
 */

const CATEGORY_LABELS = {
  turn: '턴제·두뇌',
  realtime: '실시간·아케이드',
  reaction: '반응·타자',
};

// 1단계 카탈로그 미리보기용 메타데이터 (2~5단계에서 실제 플러그인 모듈이 같은 id로 자동 교체 등록됩니다)
const PLANNED_CATALOG = [
  {
    id: 'omok',
    name: '오목',
    icon: '⚫',
    category: 'turn',
    duration: '1~3분',
    stage: 2,
    networkType: 'turn',
    description: '15x15 오목판에서 흑과 백이 번갈아 두어 가로·세로·대각선 5목을 먼저 완성하면 승리합니다.',
    controls: '터치/클릭으로 착수 (제한시간 30초)',
  },
  {
    id: 'connect4',
    name: '커넥트4',
    icon: '🔴',
    category: 'turn',
    duration: '1~2분',
    stage: 2,
    networkType: 'turn',
    description: '7x6 보드에 디스크를 떨어뜨려 먼저 4개를 일렬로 연결하는 쪽이 승리합니다.',
    controls: '열 터치/클릭 또는 좌우 키 + 스페이스',
  },
  {
    id: 'othello',
    name: '오델로',
    icon: '⚪',
    category: 'turn',
    duration: '2~3분',
    stage: 3,
    networkType: 'turn',
    description: '8x8 보드에서 상대 돌을 사이에 끼워 뒤집습니다. 둘 곳이 없으면 자동 패스됩니다.',
    controls: '가능한 칸 터치/클릭',
  },
  {
    id: 'baseball',
    name: '숫자야구',
    icon: '⚾',
    category: 'turn',
    duration: '1~3분',
    stage: 3,
    networkType: 'turn',
    description: '서로 비밀 3자리 숫자(중복 없음)를 정하고 스트라이크·볼 힌트로 상대 숫자를 먼저 맞힙니다.',
    controls: '숫자 패드 터치 또는 키보드 입력',
  },
  {
    id: 'battleship',
    name: '해전 게임',
    icon: '🚢',
    category: 'turn',
    duration: '2~3분',
    stage: 3,
    networkType: 'turn',
    description: '10x10 바다에 함선 5척을 배치하고 번갈아 포격해 상대 함대를 먼저 모두 격침하세요.',
    controls: '함선 배치(회전 버튼) 후 상대 해역 칸 선택',
  },
  {
    id: 'memory',
    name: '카드 짝 맞추기',
    icon: '🃏',
    category: 'turn',
    duration: '1~2분',
    stage: 3,
    networkType: 'turn',
    description: '같은 보드를 공유하며 두 장씩 뒤집습니다. 짝을 맞히면 한 번 더 기회를 얻습니다.',
    controls: '카드 터치/클릭',
  },
  {
    id: 'pong',
    name: '퐁',
    icon: '🏓',
    category: 'realtime',
    duration: '1~2분',
    stage: 4,
    networkType: 'realtime',
    description: '공이 점점 빨라지는 클래식 1대1 핑퐁 대결. 먼저 7점을 따내면 승리합니다.',
    controls: '모바일: 좌우 터치 드래그 / PC: A·D 또는 방향키',
  },
  {
    id: 'airhockey',
    name: '에어하키',
    icon: '🏒',
    category: 'realtime',
    duration: '1~2분',
    stage: 4,
    networkType: 'realtime',
    description: '벽 반사를 노려 퍽을 상대 골대에 밀어 넣으세요. 먼저 5점을 기록하면 승리합니다.',
    controls: '모바일: 패들 직접 드래그 / PC: 마우스 또는 WASD',
  },
  {
    id: 'tugofwar',
    name: '줄다리기 연타',
    icon: '🪢',
    category: 'realtime',
    duration: '30초',
    stage: 4,
    networkType: 'realtime',
    description: '10초 동안 화면이나 스페이스바를 더 빠르게 연타해 줄을 내 쪽으로 끌어오세요.',
    controls: '모바일: 당기기 버튼 연타 / PC: 스페이스바 연타',
  },
  {
    id: 'sumo',
    name: '스모 밀어내기',
    icon: '🤼',
    category: 'realtime',
    duration: '1~2분',
    stage: 5,
    networkType: 'realtime',
    description: '원형 경기장에서 쿨타임 대시를 활용해 상대를 링 밖으로 밀어내는 3판 2선승 대결입니다.',
    controls: '모바일: 가상 조이스틱 + 대시 / PC: WASD + 스페이스',
  },
  {
    id: 'tank',
    name: '탱크 대결',
    icon: '🛡️',
    category: 'realtime',
    duration: '1~3분',
    stage: 5,
    networkType: 'realtime',
    description: '장애물 사이를 누비며 벽에 튕기는 포탄으로 상대 탱크 체력 3을 먼저 깎으세요.',
    controls: '모바일: 조이스틱 + 발사 / PC: WASD + 스페이스',
  },
  {
    id: 'snake',
    name: '뱀 대결',
    icon: '🐍',
    category: 'realtime',
    duration: '1~2분',
    stage: 5,
    networkType: 'realtime',
    description: '같은 보드에서 먹이를 먹고 자라며 상대 몸통이나 벽에 먼저 부딪히지 않게 버티세요.',
    controls: '모바일: 방향 패드 / PC: 방향키 또는 WASD',
  },
  {
    id: 'reaction',
    name: '반응속도 대결',
    icon: '⚡',
    category: 'reaction',
    duration: '30초',
    stage: 5,
    networkType: 'realtime',
    description: '화면이 초록색으로 바뀌는 순간 먼저 터치하면 승리! 너무 일찍 누르면 반칙패입니다.',
    controls: '화면 아무 곳이나 터치 또는 스페이스바',
  },
  {
    id: 'typing',
    name: '타자 대결',
    icon: '⌨️',
    category: 'reaction',
    duration: '1~2분',
    stage: 5,
    networkType: 'realtime',
    description: '같은 한글 문장 5개를 오타 없이 먼저 입력하는 쪽이 승리합니다.',
    controls: '키보드 또는 모바일 자판 입력',
  },
  {
    id: 'rps',
    name: '가위바위보',
    icon: '✊',
    category: 'reaction',
    duration: '30초',
    stage: 5,
    networkType: 'commit-reveal',
    description: '커밋-공개 방식으로 공정하게 진행되는 3판 2선승 심리전 가위바위보입니다.',
    controls: '가위 / 바위 / 보 버튼 선택',
  },
];

const gameMap = new Map();

// 초기 카탈로그 등록 (playable: false)
PLANNED_CATALOG.forEach((meta) => {
  gameMap.set(meta.id, {
    ...meta,
    categoryLabel: CATEGORY_LABELS[meta.category] || meta.category,
    playable: false,
  });
});

/**
 * 실제 플레이 가능한 게임 플러그인을 등록합니다. (2단계부터 각 게임 파일이 호출)
 */
export function registerGame(plugin) {
  const requiredFields = ['id', 'name', 'icon', 'category', 'init', 'onRemoteEvent', 'start', 'render', 'destroy'];
  const missing = requiredFields.filter((key) => !(key in plugin));
  if (missing.length > 0) {
    throw new Error(`게임 플러그인(${plugin?.id || 'unknown'}) 필수 항목 누락: ${missing.join(', ')}`);
  }

  // 클래스 인스턴스의 prototype 메서드(init, start, render 등)가 사라지지 않도록 원본 인스턴스에 메타데이터를 보강합니다.
  if (!plugin.duration) plugin.duration = '1~2분';
  if (!plugin.description) plugin.description = '';
  if (!plugin.controls) plugin.controls = '';
  if (!plugin.networkType) {
    plugin.networkType = plugin.category === 'turn' ? 'turn' : 'realtime';
  }
  plugin.categoryLabel = CATEGORY_LABELS[plugin.category] || plugin.category;
  plugin.playable = true;

  gameMap.set(plugin.id, plugin);
}

export function getGames(filter = 'all') {
  const all = Array.from(gameMap.values());
  if (filter === 'all') return all;
  return all.filter((g) => g.category === filter);
}

export function getGameById(id) {
  return gameMap.get(id) || null;
}
