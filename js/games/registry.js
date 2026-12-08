/**
 * 게임 플러그인 레지스트리 (2인용 21종 + 3인용 20종 = 총 41종)
 *
 * [플러그인 규칙]
 * js/games/ 폴더에 게임 플러그인을 만들고 registerGame(plugin)을 호출하면
 * 레벨/단계 제한 없이 로비 게임 그리드와 방 선택 목록에 즉시 플레이 가능 상태로 자동 등록됩니다.
 *
 * 필수 필드:
 * - id, name, icon, category ('turn' | 'realtime' | 'reaction'), players (2 | 3)
 * - duration, description, controls
 * - networkType ('turn' | 'realtime' | 'commit-reveal')
 * - init(ctx), onRemoteEvent(event), start(), render(), destroy()
 */

const CATEGORY_LABELS = {
  turn: '턴제·두뇌',
  realtime: '실시간·아케이드',
  reaction: '반응·파티',
};

const gameMap = new Map();

/**
 * 게임 플러그인을 등록합니다. 모든 게임은 레벨/단계 제한 없이 바로 플레이 가능합니다.
 */
export function registerGame(plugin) {
  const requiredFields = ['id', 'name', 'icon', 'category', 'init', 'onRemoteEvent', 'start', 'render', 'destroy'];
  const missing = requiredFields.filter((key) => !(key in plugin));
  if (missing.length > 0) {
    throw new Error(`게임 플러그인(${plugin?.id || 'unknown'}) 필수 항목 누락: ${missing.join(', ')}`);
  }

  if (!plugin.players) plugin.players = 2;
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

/**
 * 게임 목록 조회 (카테고리 및 인원수 필터 지원)
 * @param {'all'|'turn'|'realtime'|'reaction'} filter
 * @param {2|3|null} players - null이면 전체 인원수 반환
 */
export function getGames(filter = 'all', players = null) {
  let list = Array.from(gameMap.values());
  if (players === 2 || players === 3) {
    list = list.filter((g) => (g.players || 2) === players);
  }
  if (filter !== 'all') {
    list = list.filter((g) => g.category === filter);
  }
  return list;
}

export function getGameById(id) {
  return gameMap.get(id) || null;
}
