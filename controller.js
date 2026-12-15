// silent-vow v3 — flow-field navigation, contact memory + lead shots, range bands,
// front-armour facing, ammo discipline (no refused fire), objective roles.
const FP = 65536, FULL = 4096;
let rules, map, side, W, H, fields = [], spawnPt = [0, 0], enemyPt = [0, 0];
const mem = new Map();      // enemy id -> {x,y,vx,vy,tick,kind,hpFrac}
const backoff = new Map();  // unit id -> {until, steer}
let lastTick = -1;

const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleTo = (ax, ay, bx, by) => Math.round(Math.atan2(by - ay, bx - ax) / (2 * Math.PI) * FULL) & (FULL - 1);
const angDiff = (a, b) => { const d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const passTile = (tx, ty) => tx >= 0 && ty >= 0 && tx < W && ty < H &&
  (rules.terrainSpeed[map.terrain[ty * W + tx]] ?? 0) > 0;

// BFS distance field from a goal point (tiles). Cheap in hello(), O(1) steering in tick().
function field(gx, gy) {
  const d = new Int32Array(W * H).fill(-1);
  let sx = clamp(Math.floor(gx / FP), 0, W - 1), sy = clamp(Math.floor(gy / FP), 0, H - 1);
  if (!passTile(sx, sy)) {
    outer: for (let r = 1; r <= 8; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && passTile(sx + dx, sy + dy)) { sx += dx; sy += dy; break outer; }
  }
  const q = new Int32Array(W * H); let head = 0, tail = 0;
  d[sy * W + sx] = 0; q[tail++] = sy * W + sx;
  while (head < tail) {
    const cur = q[head++], cx = cur % W, cy = (cur / W) | 0, cd = d[cur] + 1;
    if (cx > 0 && d[cur - 1] < 0 && passTile(cx - 1, cy)) { d[cur - 1] = cd; q[tail++] = cur - 1; }
    if (cx < W - 1 && d[cur + 1] < 0 && passTile(cx + 1, cy)) { d[cur + 1] = cd; q[tail++] = cur + 1; }
    if (cy > 0 && d[cur - W] < 0 && passTile(cx, cy - 1)) { d[cur - W] = cd; q[tail++] = cur - W; }
    if (cy < H - 1 && d[cur + W] < 0 && passTile(cx, cy + 1)) { d[cur + W] = cd; q[tail++] = cur + W; }
  }
  return d;
}
// waypoint: walk down the field gradient a few tiles from the unit
function waypoint(f, u, steps) {
  let tx = clamp(Math.floor(u.x / FP), 0, W - 1), ty = clamp(Math.floor(u.y / FP), 0, H - 1);
  if (!f || f[ty * W + tx] < 0) return null;
  for (let i = 0; i < steps; i++) {
    const cur = f[ty * W + tx]; if (cur === 0) break;
    let bx = tx, by = ty, bd = cur;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nd = f[ny * W + nx];
      if (nd >= 0 && nd < bd) { bd = nd; bx = nx; by = ny; }
    }
    if (bx === tx && by === ty) break;
    tx = bx; ty = by;
  }
  return [tx * FP + FP / 2, ty * FP + FP / 2];
}
function drive(order, u, spec, gx, gy, f, tick) {
  const b = backoff.get(u.id);
  if (b && tick < b.until) { order.throttle = -Math.round(FP * 0.7); order.steer = b.steer; return; }
  let wp = f ? waypoint(f, u, 5) : null;
  if (!wp || dist(u.x, u.y, wp[0], wp[1]) < FP * 0.6) wp = [gx, gy];
  if (dist(u.x, u.y, gx, gy) < FP * 0.7) { order.throttle = 0; return; }
  const want = angleTo(u.x, u.y, wp[0], wp[1]);
  const d = angDiff(u.heading, want);
  order.steer = clamp(Math.round(d / spec.turnRate * FP), -FP, FP);
  order.throttle = Math.abs(d) > 900 ? Math.round(FP * 0.15) : Math.abs(d) > 450 ? Math.round(FP * 0.55) : FP;
  if (u.blocked) {
    backoff.set(u.id, { until: tick + 12, steer: (u.id + (tick >> 4)) & 1 ? FP : -FP });
    order.throttle = -Math.round(FP * 0.7); order.steer = backoff.get(u.id).steer;
  }
}
const KIND_VALUE = { mbt: 14, missile: 13, artillery: 12, apc: 10, engineer: 8, scout: 6, drone: 5 };

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["mbt", "mbt", "scout", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; W = map.width; H = map.height;
    mem.clear(); backoff.clear(); lastTick = -1;
    const sp = map.spawns[side], ep = map.spawns[1 - side];
    spawnPt = [sp[0] * FP + FP / 2, sp[1] * FP + FP / 2];
    enemyPt = [ep[0] * FP + FP / 2, ep[1] * FP + FP / 2];
    fields = (h.objectives || []).map(o => field(o.x, o.y));
    fields.push(field(spawnPt[0], spawnPt[1]));       // index: objectives.length = home
    fields.push(field(enemyPt[0], enemyPt[1]));       // index: objectives.length + 1 = enemy home
    fields.push(field(W * FP / 2, H * FP / 2));       // centre
  },
  tick(o) {
    const tick = o.tick;
    // contact memory with velocity
    const seen = new Set();
    for (const c of o.contacts) {
      seen.add(c.id);
      const m = mem.get(c.id);
      const vx = Math.cos(c.heading / FULL * 2 * Math.PI) * c.speed;
      const vy = Math.sin(c.heading / FULL * 2 * Math.PI) * c.speed;
      mem.set(c.id, { id: c.id, x: c.x, y: c.y, vx, vy, tick, kind: c.kind, hpFrac: c.hpFrac, seenBy: c.seenBy });
      void m;
    }
    for (const [id, m] of mem) if (tick - m.tick > 300) mem.delete(id);
    const alive = o.units.filter(u => u.alive);
    const nObj = (o.objectives || []).length;
    const homeField = fields[nObj], centreField = fields[nObj + 2];
    // objective ranking: value, ownership, centre unlock, score state
    const myScore = o.score[side], foeScore = o.score[1 - side];
    const late = tick > (rules.maxTicks || 4800) * 0.62;
    const ranked = (o.objectives || []).map((ob, i) => {
      let v = ob.weight * (ob.owner === side ? (late && myScore > foeScore ? 1.5 : 0.45)
        : ob.owner === null ? 1.15 : 1.7);
      if (ob.weight >= 3 && tick < (rules.hill?.centreOpensAt ?? 500)) v *= 0.55;
      return { ob, i, v };
    }).sort((a, b) => b.v - a.v);
    const primary = ranked[0], secondary = ranked[1] || ranked[0];
    const scoutIds = alive.filter(u => u.kind === "scout").map(u => u.id);
    const orders = [];
    for (const u of alive) {
      const spec = rules.units[u.kind];
      const order = { id: u.id };
      const gun = spec.gun || {};
      const range = (gun.maxRange || 0) / FP;
      // target: focus fire on weak/valuable, respect anti-air
      let target = null, tScore = Infinity, tDist = Infinity, tAge = 0;
      for (const m of mem.values()) {
        const age = tick - m.tick;
        const px = m.x + m.vx * age, py = m.y + m.vy * age;
        const d = dist(u.x, u.y, px, py) / FP;
        if (d > range + 14 && age > 0) continue;
        let s = (m.hpFrac / FP) * 18 + d * 0.75 - (KIND_VALUE[m.kind] || 6) + age * 0.06;
        if (m.kind === "drone" && gun.antiAir === false) s += 60;
        if (m.kind === "drone" && gun.antiAir) s -= 18;
        if (s < tScore) { tScore = s; target = { ...m, x: px, y: py }; tDist = d; tAge = age; }
      }
      const live = target && tAge === 0;
      // role objective
      const isScout = u.kind === "scout";
      const scoutIdx = scoutIds.indexOf(u.id);
      const role = isScout && scoutIdx > 0 && secondary ? secondary : primary;
      let goal = role ? [role.ob.x, role.ob.y] : [W * FP / 2, H * FP / 2];
      let goalField = role ? fields[role.i] : centreField;
      const objRadius = role ? (role.ob.radius || 4 * FP) / FP : 4;
      const dGoal = dist(u.x, u.y, goal[0], goal[1]) / FP;
      const inObj = dGoal < objRadius * 0.75;
      // range band by kind
      const band = u.kind === "mbt" ? [15, 26] : u.kind === "scout" ? [12.5, 17]
        : u.kind === "apc" ? [9, 13] : u.kind === "missile" ? [17, 34]
        : u.kind === "artillery" ? [24, 46] : u.kind === "drone" ? [20, 29] : [10, 15];
      let hold = false, retreat = false;
      const lowHp = u.hp < u.maxHp * 0.28;
      const dryGun = u.ammo === 0 && (u.kind === "mbt" || u.kind === "artillery" || u.kind === "missile");
      if (dryGun && !live) { goal = spawnPt; goalField = homeField; retreat = true; }
      else if (target && tDist < band[0] && u.kind !== "drone") {
        // back away from threat, keeping objective side
        const awayA = Math.atan2(u.y - target.y, u.x - target.x);
        goal = [clamp(u.x + Math.cos(awayA) * (band[0] - tDist + 3) * FP, FP, (W - 1) * FP),
                clamp(u.y + Math.sin(awayA) * (band[0] - tDist + 3) * FP, FP, (H - 1) * FP)];
        goalField = null; retreat = lowHp;
      } else if (target && tDist <= band[1] && (live || tAge < 40)) {
        hold = u.kind !== "scout" || inObj || tDist > 14;
        if (u.kind === "scout" && !inObj && tDist <= band[1]) {
          // strafe around target at band distance
          const a = Math.atan2(u.y - target.y, u.x - target.x) + (u.id & 1 ? 0.55 : -0.55);
          goal = [clamp(target.x + Math.cos(a) * 15 * FP, FP, (W - 1) * FP),
                  clamp(target.y + Math.sin(a) * 15 * FP, FP, (H - 1) * FP)];
          goalField = null;
        }
      } else if (inObj && (!target || tDist > band[1])) hold = true;
      // dodge incoming artillery
      for (const inc of o.incoming || []) {
        if (inc.ticks < 50 && dist(u.x, u.y, inc.x, inc.y) < 5 * FP) {
          const a = Math.atan2(u.y - inc.y, u.x - inc.x) + Math.PI / 2;
          goal = [clamp(u.x + Math.cos(a) * 7 * FP, FP, (W - 1) * FP),
                  clamp(u.y + Math.sin(a) * 7 * FP, FP, (H - 1) * FP)];
          goalField = null; hold = false; break;
        }
      }
      if (o.canMove && !hold) { drive(order, u, spec, goal[0], goal[1], goalField, tick);
        if (live && u.reload <= 1 && u.ammo !== 0 && tDist * FP <= (gun.maxRange||0) && u.kind === "mbt") order.throttle = 0; }
      else if (hold) {
        order.throttle = 0;
        if (target && u.kind === "mbt") { // front armour to threat
          const d = angDiff(u.heading, angleTo(u.x, u.y, target.x, target.y));
          order.steer = clamp(Math.round(d / spec.turnRate * FP), -FP, FP);
        }
      }
      void retreat;
      // engineer abilities
      if (u.kind === "engineer" && u.charges) {
        if (live && tDist < 16 && u.charges.smoke > 0 && tick % 160 === (u.id % 160)) order.ability = "smoke";
        else if (inObj && u.charges.mine > 0 && tick % 47 === 0) order.ability = "mine";
      }
      // weapons
      if (target) {
        const flight = gun.shellSpeed ? Math.max(1, Math.round(tDist * FP / gun.shellSpeed)) : 0;
        const ax = Math.round(target.x + target.vx * flight), ay = Math.round(target.y + target.vy * flight);
        if (gun.lockTicks) {
          if (live && tDist * FP >= gun.minRange && tDist * FP <= gun.maxRange) {
            order.target = target.id; order.aimAt = [ax, ay];
            if (u.lockTicks >= gun.lockTicks && u.reload === 0 && u.ammo !== 0) order.fire = true;
          }
        } else if (gun.mode === "direct") {
          order.aimAt = [ax, ay];
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, ax, ay))) <= (gun.aimTolerance || 100);
          // friendly-fire lane check
          let laneClear = true;
          if (rules.friendlyFire) for (const a of alive) {
            if (a.id === u.id) continue;
            const vx = ax - u.x, vy = ay - u.y, len2 = vx * vx + vy * vy || 1;
            const t = ((a.x - u.x) * vx + (a.y - u.y) * vy) / len2;
            if (t > 0.08 && t < 0.98) {
              const px = u.x + vx * t, py = u.y + vy * t;
              if (dist(a.x, a.y, px, py) < 1.35 * FP) { laneClear = false; break; }
            }
          }
          if (live && u.reload === 0 && u.ammo !== 0 && aimed && laneClear && tDist * FP <= gun.maxRange)
            order.fire = true;
          else if (spec.secondary && live && u.reload2 === 0 && tDist * FP <= spec.secondary.maxRange &&
                   Math.abs(angDiff(u.turret, angleTo(u.x, u.y, ax, ay))) <= (spec.secondary.aimTolerance || 100))
            order.fire = true;
        } else if (gun.mode === "indirect") {
          const fTicks = Math.round(40 + tDist * 1); // ~2s + 0.05s/tile at 20Hz
          const px = Math.round(target.x + target.vx * fTicks), py = Math.round(target.y + target.vy * fTicks);
          const d = dist(u.x, u.y, px, py);
          if ((live || tAge < 60) && u.reload === 0 && u.ammo !== 0 && d >= gun.minRange && d <= gun.maxRange)
            order.fire = [clamp(px, FP, (W - 1) * FP), clamp(py, FP, (H - 1) * FP)];
          else if (spec.secondary && live && u.reload2 === 0 && tDist * FP <= spec.secondary.maxRange)
            order.fire = true;
        } else if (spec.secondary && live && u.reload2 === 0 && tDist * FP <= spec.secondary.maxRange) {
          order.fire = true;
        }
      }
      orders.push(order);
    }
    lastTick = tick;
    return { units: orders };
  },
};
