/**
 * 게임 플러그인 레지스트리
 *
 * [플러그인 규칙]
 * js/games/ 폴더에 게임 파일 1개를 만들고 registerGame(plugin)을 호출하면
 * 레벨/단계 제한 없이 로비 게임 그리드와 방 선택 목록에 즉시 플레이 가능 상태로 자동 등록됩니다.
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

const gameMap = new Map();

/**
 * 게임 플러그인을 등록합니다. 등록되는 모든 게임은 레벨/단계 제한 없이 바로 플레이 가능합니다.
 */
export function registerGame(plugin) {
  const requiredFields = ['id', 'name', 'icon', 'category', 'init', 'onRemoteEvent', 'start', 'render', 'destroy'];
  const missing = requiredFields.filter((key) => !(key in plugin));
  if (missing.length > 0) {
    throw new Error(`게임 플러그인(${plugin?.id || 'unknown'}) 필수 항목 누락: ${missing.join(', ')}`);
  }

  // 클래스 인스턴스의 prototype 메서드(init, start, render 등)를 유지하도록 원본 인스턴스에 메타데이터 보강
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
