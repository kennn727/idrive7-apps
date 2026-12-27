'use strict';
/**
 * rescan.js - Engine Config Lite: look again for the engine unit when it was not
 * found at start-up (it sleeps with the ignition off). Every EVERY_MS for the first
 * TRIES attempts, then every SLOW_MS; reads only (the same identification as at start).
 *
 *   const tick = rescan({ car, dmeLost, controller, log, onChange });
 *   setInterval(tick, EVERY_MS);
 */
const EVERY_MS = 15000, SLOW_MS = 60000, TRIES = 4;

function rescan(o) {
    const now = o.now || Date.now;
    let busy = false, tries = 0, last = 0;
    return function tick() {
        const d = o.car.data(), on = d.condition >= 7 || d.rpm > 400;
        if (!o.dmeLost()) { tries = 0; return null; }
        if (busy || !on || d.demo || !o.controller.link || !o.controller.link.available) return null;
        if (tries >= TRIES && now() - last < SLOW_MS) return null;
        busy = true; tries++; last = now();
        if (tries <= TRIES) o.log.info('looking again (ignition on): the engine unit was not found yet');
        return Promise.resolve(o.controller.refresh()).then(() => o.onChange && o.onChange())
            .catch((e) => o.log.error('looking again', e)).then(() => { busy = false; });
    };
}

module.exports = { rescan, EVERY_MS, SLOW_MS, TRIES };
