'use strict';
/**
 * Engine Config Lite - text-only exhaust flap control for BMW iDrive 7 (MGU).
 *
 * Derived from cauliflowermossgrape/idrive7-apps apps/live_adjustments (MIT).
 * Changes from Engine Config:
 *   - native HMI menu + text only: no canvas, no pictures, no animation, no GPU renderer;
 *   - autostart: the background controller starts with the head unit;
 *   - only four actions: OPEN, CLOSED, OEM and DRIVE MODE;
 *   - tuning (MHD/BM3), xDrive, the steering-wheel shortcut and their menus are removed.
 *
 * The original exhaust-flap state machine (controller.js) and its mode/hold/RPM
 * protection rules (auto.js) are kept. The arm switch ships off (simulated only).
 */
const mgu = require('./kit/mgu');
const Car = require('./kit/car');
const { Controller, REFRESH_KEYS } = require('./controller');
const { AutoFlap, flapFor, modeName } = require('./auto');
const { rescan, EVERY_MS: RESCAN_MS } = require('./rescan');

const FES = 'de.bmw.infotainment.drivingexcitement.FES';
const RPM_STALE_MS = 5000;
const BUTTON_MODES = { BTN_OPEN: 'OPEN', BTN_CLOSE: 'CLOSED', BTN_OEM: 'OEM', BTN_DRIVE: 'DRIVE' };
const MODE_LABEL = { OPEN: '打开阀门', CLOSED: '关闭阀门', OEM: '原厂控制', DRIVE: '模式控制' };
const READ_LABEL = { OPEN: '打开', CLOSED: '关闭', OEM: '原厂控制' };
const fmtRpm = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** The two text lines of the menu. Kept pure so it is easy to test without the HMI. */
function textFor(controller, auto, flags) {
    flags = flags || {};
    const armed = controller.armedSetting;
    const v = controller.view();
    const selected = auto.selected();
    let choice = MODE_LABEL[selected] || selected;
    if (selected === 'DRIVE' && auto.drive != null) {
        const target = flapFor(auto.drive) || auto.desired;
        const driveName = modeName(auto.drive) || String(auto.drive);
        if (target) choice += '（' + driveName + ' → ' + (MODE_LABEL[target] || target) + '）';
    }

    let reading;
    if (v.busy) reading = '正在发送…';
    else if (!armed) reading = v.confirmed !== 'UNKNOWN' && READ_LABEL[v.confirmed] ? '模拟：' + READ_LABEL[v.confirmed] : '未读回';
    else if (READ_LABEL[v.confirmed]) reading = '已读回：' + READ_LABEL[v.confirmed];
    else if (v.accepted === false) reading = '未读回（操作被拒绝）';
    else if (v.accepted === true) reading = '已发送，未读回';
    else reading = '未读回';

    const line1 = '当前选择：' + choice + '　｜　阀门：' + reading;
    let note;
    if (flags.panicked) note = 'Stop all 已启用：阀门交回原厂控制。';
    else if (!armed) note = '实车控制未启用（仅模拟，不操作真实阀门）。请在下方把“实车控制”设为开启。';
    else if (v.comm === 'ERROR') note = '诊断初始化失败，详见应用日志。';
    else if (v.comm !== 'OK') note = '等待车辆连接（诊断接口尚未就绪）…';
    else if (v.blocked) note = '未找到兼容的排气阀控制单元（需要发动机控制单元支持）。';
    else if (v.accepted === false) note = '上次操作未成功：车辆拒绝了请求，或当前条件不允许。';
    else if (auto.rpmLost) note = '转速信号丢失：已交回原厂控制；请重新选择“关闭阀门”。';
    else if (auto.desired === 'CLOSED' && auto.paused && auto.why === 'nosignal') note = '无有效转速信号：关闭已暂停，车辆暂时接管。';
    else if (auto.desired === 'CLOSED' && auto.paused) note = '超过 ' + fmtRpm(auto.limit) + ' rpm：关闭已暂停，车辆暂时接管。';
    else if (auto.linkOn) note = auto.drive == null ? '模式控制：等待驾驶模式信号…' : '模式控制已开启：切换驾驶模式时自动调整阀门。';
    else if (auto.desired === 'OEM') note = '原厂控制：由车辆自行管理排气阀门。';
    else if (auto.holdOn && auto.nextAt) note = '保持中：每 ' + Math.round(auto.holdMs / 1000) + ' 秒重发一次指令。';
    else note = '打开或关闭请求约 20 秒后会被车辆收回，请按需重发。';
    return [line1, note];
}

/**
 * Everything that has to work without the menu being visible. The app is
 * `autostart`, so MainApp starts this background path with the head unit.
 */
async function background(bg) {
    const { settings, signals, log, spec, dataDir } = bg;
    const base = { settings, signals, log, spec: spec || {}, dataDir };
    const controller = new Controller(base);
    const car = new Car(base, ['rpm', 'condition']);
    const listeners = [];
    const notify = () => listeners.forEach((fn) => { try { fn(); } catch (e) { log.error('notify', e); } });

    // live engine speed for the Close RPM guard; never demo data and never a stale value
    const rpm = () => {
        const d = car.data();
        if (d.demo || !Number.isFinite(d.rpm) || d.rpm < 0 || !car.lastCar || Date.now() - car.lastCar > RPM_STALE_MS) return null;
        return d.rpm;
    };
    const ignitionOn = () => { const d = car.data(); return !d.demo && d.condition >= 7; };
    const auto = new AutoFlap({
        controller,
        get: (k) => settings.get(k),
        set: (k, v) => settings.set(k, v),
        rpm, ignitionOn, log, onChange: notify,
    });

    // after each DME re-detect, let AutoFlap see what was read (Drive mode makes it apply again)
    const repick = controller.repick.bind(controller);
    controller.repick = async () => { const state = await repick(); await auto.dmeRead(state.confirmed); return state; };

    // Stop all (kit/runtime/panic.js): hand the flap back to the car and send nothing else until it ends
    let panicked = false;
    const rawSetMode = controller.setMode.bind(controller);
    controller.setMode = (mode) => (panicked && mode !== 'OEM' ? Promise.resolve(controller.state) : rawSetMode(mode));
    if (bg.onPanic) {
        bg.onPanic((on) => {
            panicked = !!on;
            if (panicked && (controller.state.requested !== 'OEM' || ['OPEN', 'CLOSED'].indexOf(controller.state.confirmed) >= 0)) {
                rawSetMode('OEM').then(notify).catch((e) => log.error('stop all', e));
            }
            notify();
        });
    }
    const press = (mode) => {
        if (panicked && mode !== 'OEM') return Promise.resolve(controller.state);
        const p = auto.press(mode);
        notify();
        return Promise.resolve(p).then(notify).catch((e) => { log.error('action', e); notify(); });
    };

    // setting changes: arm/disarm needs a DME re-detect; the rest is AutoFlap's (hold, rpm limit, drive link)
    const lost = () => controller.armedSetting && !(controller.ident && controller.ident.present);
    settings.onChange((key) => {
        Promise.resolve(REFRESH_KEYS.indexOf(key) >= 0 || lost() ? controller.refresh() : null)
            .then(() => auto.settingsChanged(key))
            .then(notify).catch((e) => log.error('settings', e));
    });

    // the driving mode (notified on change), also while the menu is not on screen
    Promise.resolve(signals.watch(FES, '1', {
        statusFESVehicleDynamicSwitchHMI: (s) => {
            const p = auto.driveMode(s && s.actualValueModeDrivingExperience);
            notify();
            if (p) Promise.resolve(p).then(notify).catch((e) => log.error('drive mode', e));
        },
    }, log)).then((s) => log.info('drive mode ' + (s && s.error ? 'error: ' + s.error : 'subscribed')))
        .catch((e) => log.warn('drive mode: ' + (e && e.message || e)));

    // the Close RPM guard and no-RPM fail-safe; runs also in the background
    setInterval(() => { auto.tick().catch((e) => log.error('rpm', e)); }, 250);
    // DME not found at start-up (ignition off): look again while the ignition is on
    const rescanTick = rescan({ car, dmeLost: lost, controller, log, onChange: notify });
    setInterval(() => { try { rescanTick(); } catch (e) { log.error('rescan', e); } }, RESCAN_MS);

    await controller.start();
    // If the driving-mode signal arrived while controller.start() was still looking for
    // the DME, AutoFlap's first try went to the simulator. Now the real adapter is chosen:
    // apply the wanted mode again. (linkUp sets sent=OEM first, so a Drive-mode target is sent.)
    if (controller.link && controller.link.available) await auto.linkUp();
    // the diagnostic link often comes up after the app started (at boot): detect again then
    if (controller.link) {
        controller.link.onAvailable((on) => controller.refresh().then(() => (on ? auto.linkUp() : null))
            .then(notify).catch((e) => log.error('link', e)));
    }
    notify();
    log.info('exhaust_lite ready (source=' + controller.source + ', adapter=' + controller.adapter.name + ')');
    return {
        controller, auto, car,
        press,
        isPanicked: () => panicked,
        onChange(fn) { listeners.push(fn); },
    };
}

mgu.run({
    background,
    async start(ctx) {
        const engine = ctx.background || await background(ctx);
        const { controller, auto } = engine;
        const { ui, log } = ctx;
        let lastStatus = null, lastNote = null;

        const refresh = () => {
            let lines;
            try { lines = textFor(controller, auto, { panicked: engine.isPanicked && engine.isPanicked() }); }
            catch (e) { log.error('status text', e); return; }
            if (lines[0] !== lastStatus) { lastStatus = lines[0]; ui.text('VALVE_STATUS', lines[0]); }
            if (lines[1] !== lastNote) { lastNote = lines[1]; ui.text('VALVE_NOTE', lines[1]); }
        };

        engine.onChange(refresh);
        Object.keys(BUTTON_MODES).forEach((id) => {
            ui.onClick(id, () => engine.press(BUTTON_MODES[id]));
        });
        if (ui.onVisible) ui.onVisible((name, on) => { if (name === 'MAIN' && on) refresh(); });
        refresh();
    },
});

module.exports = { background, textFor };
