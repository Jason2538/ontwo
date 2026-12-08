/**
 * 게임 플러그인 레지스트리 (2인 · 3인 · 4인 전체 통합 지원)
 *
 * [플러그인 규칙]
 * js/games/ 폴더에 게임 플러그인을 만들고 registerGame(plugin)을 호출하면
 * 레벨/단계 제한 없이 로비 게임 그리드와 방 선택 목록에 즉시 플레이 가능 상태로 자동 등록됩니다.
 *
 * 필수 필드:
 * - id, name, icon, category ('turn' | 'realtime' | 'reaction'), players (2 | 3 | 4)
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

export function registerGame(rawPlugin) {
  let plugin = rawPlugin;
  if (plugin && typeof plugin.create === 'function' && typeof plugin.init !== 'function') {
    let instance = null;
    const factory = plugin.create;
    plugin = {
      ...plugin,
      init(ctx) {
        if (instance && typeof instance.destroy === 'function') {
          try { instance.destroy(); } catch { /* ignore */ }
        }
        instance = factory();
        instance.init(ctx);
      },
      start() {
        instance?.start?.();
      },
      render() {
        instance?.render?.();
      },
      onRemoteEvent(ev) {
        if (!instance || typeof instance.onRemoteEvent !== 'function') return;
        if (instance.onRemoteEvent.length >= 2) {
          instance.onRemoteEvent(ev?.type, ev?.payload, ev);
        } else {
          instance.onRemoteEvent(ev);
        }
      },
      destroy() {
        if (instance && typeof instance.destroy === 'function') {
          instance.destroy();
        }
        instance = null;
      },
    };
  }

  const requiredFields = ['id', 'name', 'icon', 'category', 'init', 'onRemoteEvent', 'start', 'render', 'destroy'];
  const missing = requiredFields.filter((key) => !(key in plugin));
  if (missing.length > 0) {
    throw new Error(`게임 플러그인(${plugin?.id || 'unknown'}) 필수 항목 누락: ${missing.join(', ')}`);
  }

  const p = Number(plugin.players);
  plugin.players = p === 4 ? 4 : p === 3 ? 3 : 2;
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
 * @param {2|3|4|null} players - null이면 전체 인원수 반환
 */
export function getGames(filter = 'all', players = null) {
  let list = Array.from(gameMap.values());
  if (players === 2 || players === 3 || players === 4) {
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

export function getGameCounts() {
  const all = Array.from(gameMap.values());
  return {
    total: all.length,
    p2: all.filter((g) => g.players === 2).length,
    p3: all.filter((g) => g.players === 3).length,
    p4: all.filter((g) => g.players === 4).length,
  };
}
