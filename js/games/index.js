/**
 * 91종 게임 플러그인 전체 자동 등록 진입점
 * - 2인 대결: 31종 (기존 21종 + 확장 10종)
 * - 3인 전용: 30종 (기존 20종 + 확장 10종)
 * - 4인 전용: 30종 (아레나 8종 + 스피드 11종 + 두뇌·파티 11종)
 */
// 2인 대결 (31종)
import './omok.js';
import './connect4.js';
import './othello.js';
import './baseball.js';
import './battleship.js';
import './memory.js';
import './dotsboxes.js';
import './penalty.js';
import './pong.js';
import './airhockey.js';
import './tugofwar.js';
import './sumo.js';
import './tank.js';
import './snake.js';
import './whackamole.js';
import './meteor.js';
import './reaction.js';
import './typing.js';
import './rps.js';
import './bombpass.js';
import './mathsprint.js';
import './extra2p.js';

// 3인 전용 대결 (20종 + 아래 party4p 확장 10종 = 총 30종)
import './party3p/arena3p.js';
import './party3p/action3p.js';
import './party3p/speed3p.js';
import './party3p/mind3p.js';

// 4인 전용 대결 (30종) + 3인 확장 (10종)
import './party4p/arena4p.js';
import './party4p/speed4p.js';
import './party4p/mind4p.js';
