'use strict';

/* Engine Config Lite (apps/exhaust_lite) without an SDK or car:
 *   - manifest: native menu only, four actions, no renderer dependency, autostart;
 *   - background(): starts with the car, follows the driving mode without the page;
 *   - native UI wiring and the two text lines;
 *   - rescan: looks for the DME again when the ignition comes on;
 *   - the reused AutoFlap / Controller behaviour is covered by
 *     test_live_adjustments_exhaust.js (the original tests; the lite app passes
 *     the AutoFlap and exhaust controller parts unchanged).
 *
 *   node kit/tools/test_exhaust_lite.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..', '..');
const APP = path.join(ROOT, 'apps', 'exhaust_lite');
const KIT = path.join(ROOT, 'kit', 'runtime');

let captured = null;
const load = Module._load;
Module._load = function (req, parent, isMain) {
    if (req === './kit/mgu' && parent && parent.filename === path.join(APP, 'main.js')) {
        return { run(impl) { captured = impl; } };
    }
    if (req.startsWith('./kit/')) return load.call(this, path.join(KIT, req.slice(6)), parent, isMain);
    return load.call(this, req, parent, isMain);
};
const main = require(path.join(APP, 'main.js'));

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const hx = (a) => a.map((b) => b.toString(16).padStart(2, '0')).join(' ');
const results = [];
async function t(name, fn) {
    try { await fn(); results.push('PASS  ' + name); }
    catch (e) { results.push('FAIL  ' + name + ' :: ' + (e && e.stack || e)); }
}

function makeSettings(init) {
    const values = Object.assign({ arm: 'off', hold: 'on', closeLimit: '4000', driveLink: 'off', demo: 'off' }, init || {});
    const change = [];
    return {
        values,
        get: (k) => values[k],
        set(k, v) { values[k] = v; change.slice().forEach((fn) => fn(k, v)); },
        onChange(fn) { change.push(fn); },
    };
}

/** Some/IP, TASU frames and a fake Bosch MG1 whose electrical flap answers 0x2F 60FD. */
function makeSignals(o) {
    o = o || {};
    const dme = { tester: 9000, sent: [] };
    const watchers = new Map();
    let reply = null;
    const frame = (u, delay) => setTimeout(() => reply && reply({ udsResponse: Buffer.from([0, 0, 0, 0, 0, 0, 0x12, 0, 0].concat(u)) }), delay || 2);
    const signals = {
        watch(iface, instance, handlers) {
            Object.keys(handlers || {}).forEach((f) => {
                const k = iface + '.' + f;
                if (!watchers.has(k)) watchers.set(k, []);
                watchers.get(k).push(handlers[f]);
            });
            // a car can deliver the driving mode at once, while controller.start() is still reading the DME
            if (o.fesNow !== undefined && iface === 'de.bmw.infotainment.drivingexcitement.FES') {
                handlers.statusFESVehicleDynamicSwitchHMI({ actualValueModeDrivingExperience: o.fesNow });
            }
            return Promise.resolve({ iface, available: true, error: null, shutdown() {} });
        },
        emit(iface, values) {
            Object.keys(values).forEach((f) => (watchers.get(iface + '.' + f) || []).forEach((fn) => fn(values[f])));
        },
        async proxy() { return {}; },
        async on(p, event, fn) { reply = fn; },
        async onAvailable(p, fn) { fn(true); },
        async call(p, method, req) {
            const sid = req.serviceID, d = [...req.udsData];
            dme.sent.push(hx([sid].concat(d)));
            if (sid === 0x22) {
                const did = (d[0] << 8) | d[1];
                if (did === 0xF190) frame([0x62, 0xF1, 0x90].concat([...'WBATEST'].map((c) => c.charCodeAt(0))));
                else if (did === 0x62FD) frame([0x62, 0x62, 0xFD, dme.tester >> 8, dme.tester & 255]);
                else if (did === 0x64FD) frame([0x62, 0x64, 0xFD, 0]);
                else frame([0x7F, 0x22, 0x31]);
            } else if (sid === 0x2F) {
                if (d[2] === 3) dme.tester = (d[3] << 8) | d[4];
                if (d[2] === 0) dme.tester = 9000;
                frame([0x6F].concat(d));
            }
            return 'NO_ERROR';
        },
    };
    return { signals, dme, f2: () => dme.sent.filter((x) => x.startsWith('2f')) };
}

function makeUi() {
    const clicks = {}, texts = {}, visible = [];
    return {
        ui: {
            onClick(id, fn) { clicks[id] = fn; },
            text(name, value) { texts[name] = value; },
            onVisible(fn) { visible.push(fn); },
        },
        clicks, texts,
        show(on) { visible.forEach((fn) => fn('MAIN', on)); },
    };
}

async function startEngine(env, settings) {
    const bg = { settings, signals: env.signals, log: quiet, spec: {}, dataDir: path.join(ROOT, 'dist', 'exhaust-lite-test-data'), onPanic() {} };
    const engine = await main.background(bg);
    const h = makeUi();
    await captured.start({ background: engine, ui: h.ui, log: quiet });
    return { engine, h };
}

async function manifestTests() {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    await t('manifest: four actions only, native text menu, no renderer requirement, autostart', async () => {
        assert.strictEqual(spec.id, 'exhaust_lite');
        assert.strictEqual(spec.autostart, true);
        assert.strictEqual(spec.requires, undefined);
        assert.deepStrictEqual(spec.mguHmi, ['ID7']);
        assert.strictEqual(spec.screens.length, 1);
        assert.strictEqual(spec.screens[0].kind, 'menu');
        const buttons = spec.screens[0].items.filter((x) => x[0] === 'button').map((x) => x[1]);
        assert.deepStrictEqual(buttons, ['BTN_OPEN', 'BTN_CLOSE', 'BTN_OEM', 'BTN_DRIVE']);
        assert.ok(spec.screens[0].items.filter((x) => x[0] === 'text').length === 2);
        assert.ok(!spec.screens.some((s) => s.kind === 'canvas'));
        assert.ok(!/renderer|canvas|image|animation/i.test(JSON.stringify(spec.screens)));
    });
    await t('manifest: only the safety settings remain (no tuning/xDrive/theme/layout)', async () => {
        assert.deepStrictEqual(spec.settings.filter((s) => !s.hidden).map((s) => s.key), ['arm', 'hold', 'closeLimit']);
        assert.deepStrictEqual(spec.settings.filter((s) => s.hidden).map((s) => s.key), ['driveLink', 'demo']);
        assert.strictEqual(spec.settings.find((s) => s.key === 'arm').default, 'off');
        assert.strictEqual(spec.settings.find((s) => s.key === 'hold').default, 'on');
        assert.strictEqual(spec.settings.find((s) => s.key === 'closeLimit').default, '4000');
        for (const removed of ['tuner', 'mapPin', 'mapPinCode', 'xdrive', 'xdriveWheel', 'xdriveWheelHold', 'theme', 'layout', 'renderer']) {
            assert.ok(!spec.settings.some((s) => s.key === removed), removed + ' is still in the manifest');
        }
    });
    await t('manifest: app code has no canvas / renderer / image / animation output', async () => {
        const mainSrc = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
        assert.ok(!/\.canvas\(|ctx\.loop|ui\.image|kit\/gauges|kit\/canvas|kit\/record|muffler_img|\bUI\.draw\b/.test(mainSrc));
        assert.ok(!/tune\.js|xdrive|cancel_hold|pin\.js|bm3_protocol|mhd\.js/.test(fs.readdirSync(APP).join(' ')));
    });
    await t('manifest: no tool required by the Store (no idrive7-renderd / mgu-inputgate)', async () => {
        const repoSrc = fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8');
        // the manifest field is what the Store reads for one app; the two tools stay for the other apps
        assert.ok(!/requires/.test(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')));
        assert.ok(repoSrc.indexOf('"apps"') >= 0);
    });
}

async function autoStartTests() {
    await t('starts in the background in Drive mode, with no UI opened: Sport Open sent automatically', async () => {
        const env = makeSignals(), settings = makeSettings({ arm: 'on', driveLink: 'on', hold: 'off' });
        const { engine } = await startEngine(env, settings);
        assert.deepStrictEqual(env.f2(), [], 'opening the app sends no flap command');
        env.signals.emit('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: { actualValueModeDrivingExperience: 1 } });
        await sleep(40);
        assert.deepStrictEqual(env.f2(), ['2f 60 fd 03 03 e8'], 'Drive mode chose Sport -> Open');
        assert.strictEqual(engine.auto.selected(), 'DRIVE');
        engine.auto._stop();
    });
    await t('starts in the background disarmed: nothing is read or sent, and the menu says simulated', async () => {
        const env = makeSignals(), settings = makeSettings({ arm: 'off', driveLink: 'on', hold: 'off' });
        const { engine, h } = await startEngine(env, settings);
        assert.strictEqual(env.dme.sent.length, 0);
        await engine.press('OPEN');
        assert.strictEqual(env.f2().length, 0);
        assert.ok(/模拟：打开/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        assert.ok(/实车控制未启用/.test(h.texts.VALVE_NOTE), h.texts.VALVE_NOTE);
    });
    await t('autostart: the FES watch is installed by background before the menu is ever opened', async () => {
        const env = makeSignals(), settings = makeSettings({ arm: 'on', driveLink: 'on', hold: 'off' });
        const bg = { settings, signals: env.signals, log: quiet, spec: {}, dataDir: path.join(ROOT, 'dist', 'exhaust-lite-test-data') };
        await main.background(bg);
        env.signals.emit('de.bmw.infotainment.vehicle.CDS', { statusEngineSpeed2: { actualValueRPMEngineCrankshaft: 3600 } });
        env.signals.emit('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: { actualValueModeDrivingExperience: 7 } });
        await sleep(40);
        assert.strictEqual(env.f2().pop(), '2f 60 fd 03 23 28', 'Eco Pro chosen without UI -> Close');
    });
    await t('autostart race: driving mode arriving while the DME is still being identified is applied after start', async () => {
        const env = makeSignals({ fesNow: 1 }), settings = makeSettings({ arm: 'on', driveLink: 'on', hold: 'off' });
        await startEngine(env, settings);
        assert.deepStrictEqual(env.f2(), ['2f 60 fd 03 03 e8'], 'the early Sport mode was sent for real after the DME was identified');
    });
}

async function uiTests() {
    await t('native menu buttons: Open / Close / OEM / Drive mode, with read-back text', async () => {
        const env = makeSignals(), settings = makeSettings({ arm: 'on', hold: 'off' });
        const { engine, h } = await startEngine(env, settings);
        env.signals.emit('de.bmw.infrastructure.VehicleCondition', { VehicleCondition: { statusConditionVehicle: 'FAHREN' } });
        env.signals.emit('de.bmw.infotainment.vehicle.CDS', { statusEngineSpeed2: { actualValueRPMEngineCrankshaft: 3600 } }); // 900 rpm
        assert.deepStrictEqual(Object.keys(h.clicks).sort(), ['BTN_CLOSE', 'BTN_DRIVE', 'BTN_OEM', 'BTN_OPEN']);
        assert.ok(/当前选择：原厂控制/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        await h.clicks.BTN_OPEN();
        assert.strictEqual(env.f2().pop(), '2f 60 fd 03 03 e8');
        assert.ok(/当前选择：打开阀门/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        assert.ok(/已读回：打开/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        await h.clicks.BTN_CLOSE();
        assert.strictEqual(env.f2().pop(), '2f 60 fd 03 23 28');
        assert.ok(/已读回：关闭/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        await h.clicks.BTN_OEM();
        assert.strictEqual(env.f2().pop(), '2f 60 fd 00');
        assert.ok(/当前选择：原厂控制/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        h.show(true);
        assert.ok(/原厂控制/.test(h.texts.VALVE_NOTE), h.texts.VALVE_NOTE);
    });
    await t('Drive mode via the menu follows FES: Sport Open, Comfort OEM, Eco Pro Close (rpm guard ready)', async () => {
        const env = makeSignals(), settings = makeSettings({ arm: 'on', hold: 'off' });
        const { engine, h } = await startEngine(env, settings);
        env.signals.emit('de.bmw.infotainment.vehicle.CDS', { statusEngineSpeed2: { actualValueRPMEngineCrankshaft: 3600 } });
        env.signals.emit('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: { actualValueModeDrivingExperience: 1 } });
        await h.clicks.BTN_DRIVE();
        assert.ok(/模式控制（Sport → 打开阀门）/.test(h.texts.VALVE_STATUS), h.texts.VALVE_STATUS);
        assert.strictEqual(env.f2().pop(), '2f 60 fd 03 03 e8');
        env.signals.emit('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: { actualValueModeDrivingExperience: 4 } });
        await sleep(40);
        assert.strictEqual(env.f2().pop(), '2f 60 fd 00', 'Comfort -> OEM');
        env.signals.emit('de.bmw.infotainment.drivingexcitement.FES', { statusFESVehicleDynamicSwitchHMI: { actualValueModeDrivingExperience: 7 } });
        await sleep(40);
        assert.strictEqual(env.f2().pop(), '2f 60 fd 03 23 28', 'Eco Pro -> Close');
        env.signals.emit('de.bmw.infotainment.vehicle.CDS', { statusEngineSpeed2: { actualValueRPMEngineCrankshaft: 18000 } }); // 4500 rpm
        await sleep(450);
        assert.strictEqual(env.f2().pop(), '2f 60 fd 00', 'above 4,000 rpm the Close is handed back');
        assert.ok(/超过 4,000 rpm/.test(h.texts.VALVE_NOTE), h.texts.VALVE_NOTE);
        engine.auto._stop();
    });
    await t('textFor: rejected command note and rejected reading', async () => {
        const c = { armedSetting: true, view: () => ({ confirmed: 'UNKNOWN', accepted: false, busy: false, comm: 'OK', blocked: false }) };
        const a = { selected: () => 'OPEN', drive: null, desired: 'OPEN', linkOn: false, holdOn: false, nextAt: 0 };
        const [l, n] = main.textFor(c, a, {});
        assert.ok(/操作被拒绝/.test(l), l);
        assert.ok(/上次操作未成功/.test(n), n);
    });
}

async function rescanTests() {
    await t('rescan: nothing while the ignition is off or demo; called again when the ignition is on; then backs off', async () => {
        const { rescan, SLOW_MS, TRIES } = require(path.join(APP, 'rescan.js'));
        let clock = 0, n = 0;
        const car = { v: { condition: 5, rpm: 0, demo: false }, data() { return Object.assign({}, this.v); } };
        let present = false, answer = true;
        const controller = { link: { available: true }, refresh() { n++; if (answer && car.v.condition >= 7) present = true; return Promise.resolve(); } };
        const tick = rescan({ car, dmeLost: () => !present, controller, log: quiet, onChange() {}, now: () => clock });
        await tick(); await tick(); assert.strictEqual(n, 0);
        car.v.demo = true; car.v.condition = 10; await tick(); assert.strictEqual(n, 0);
        car.v.demo = false; await tick(); assert.strictEqual(n, 1); assert.ok(present);
        await tick(); await tick(); assert.strictEqual(n, 1);
        present = false; answer = false;
        for (let i = 0; i < TRIES + 3; i++) { clock += 15000; await tick(); }
        assert.strictEqual(n, 1 + TRIES);
        clock += SLOW_MS; await tick(); assert.strictEqual(n, 2 + TRIES);
        car.v.condition = 5; car.v.rpm = 800; clock += SLOW_MS; await tick(); assert.strictEqual(n, 3 + TRIES);
    });
}

(async () => {
    await manifestTests();
    await autoStartTests();
    await uiTests();
    await rescanTests();
    results.forEach((l) => console.log(l));
    const failed = results.filter((l) => l.startsWith('FAIL')).length;
    console.log(failed ? failed + ' of ' + results.length + ' failed' : 'Engine Config Lite checks: all ' + results.length + ' passed');
    process.exit(failed ? 1 : 0);
})();
