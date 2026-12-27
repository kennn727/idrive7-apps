'use strict';
/**
 * controller.js - the exhaust-flap state machine for Engine Config Lite.
 *
 * Derived from cauliflowermossgrape/idrive7-apps apps/live_adjustments/controller.js
 * (MIT). This trimmed copy keeps only BMW's electric exhaust-flap job. The tuning
 * functions of the original app (MHD / BM3 engine maps, burbles, Active Sound,
 * Max Cooling) and xDrive are not part of this app.
 *
 * It separates:
 *   requested - the mode the user picked (OEM / OPEN / CLOSED)
 *   accepted  - whether the DME (or the simulator) accepted the request
 *   confirmed - the flap state read back from the car ('OPEN'/'OEM'/'CLOSED'/'UNKNOWN')
 *
 * It never presents a request as done: if there is no reliable read-back, confirmed
 * stays UNKNOWN rather than assuming the flap moved. Opening the app sends NOTHING;
 * a command leaves only on an explicit setMode() from a button (or, with Drive mode
 * chosen, on a driving-mode change made by AutoFlap).
 */
const { DiagLink } = require('./diaglink');
const adapters = require('./adapters');

const MODES = ['OEM', 'OPEN', 'CLOSED'];
const REFRESH_KEYS = ['arm'];                   // the settings refresh() depends on

class Controller {
    constructor(ctx) {
        this.ctx = ctx;
        this.log = ctx.log;
        this.link = null;
        this.ident = { present: false };
        this.adapter = adapters.Simulated;
        this.real = false;
        this.pickReason = 'starting';
        this.state = {
            requested: 'OEM',       // shown at start; NOT sent on open
            accepted: null,         // null = nothing requested yet
            confirmed: 'UNKNOWN',
            comm: 'NONE',           // NONE | OK | ERROR
            busy: false,
            error: null,
        };
        this._oemQueued = false;    // OEM pressed while a command was in flight: sent right after it
        this._flight = null;        // the flap command in flight (with the OEM queued behind it)
        this._sends = 0;            // flap commands so far
    }

    /** The app's arm switch: Armed = talk to the car DME;
     * Disarmed (default) = simulated only, nothing is sent to the car. */
    get armedSetting() { return this.ctx.settings.get('arm') === 'on'; }
    get source() { return this.armedSetting ? 'car' : 'sim'; }
    get simulated() { return !this.real; }

    availableModes() { return ['OEM', 'OPEN', 'CLOSED']; }

    /**
     * Kept for the shared AutoFlap module, which was written for the original
     * Engine Config and also supports tuned DMEs. Engine Config Lite never uses
     * those paths, so they are permanently off here.
     */
    get mhdFlap() { return false; }

    /** Set up the link and pick the adapter. READ-ONLY: detects the DME and reads
     * the flap state if the adapter can; it never actuates. */
    async start() {
        try {
            this.link = await new DiagLink(this.ctx.signals, this.log).init();
            this.state.comm = this.link.available ? 'OK' : 'NONE';
        } catch (e) {
            this.state.comm = 'ERROR';
            this.state.error = String(e && e.message || e);
            this.log.warn('diag init: ' + this.state.error);
        }
        await this.refresh();
    }

    /** Re-detect the DME, re-pick the adapter and read the current state (read-only).
     * Disarmed sends nothing to the car, not even the identity reads. */
    async refresh() {
        // a disarm waits for the flap command in flight and an OEM pressed meanwhile
        // (pressed while armed, the hand-back to the car still goes); from then on
        // nothing goes to the car
        if (!this.armedSetting && this.state.busy && this._flight) await this._flight;
        adapters.armReal(this.armedSetting);        // arm/disarm from the setting before picking
        if (this.link && this.link.available && this.source === 'car') {
            try { this.ident = await this.link.identifyDme(); } catch (e) { this.ident = { present: false }; }
        } else {
            this.ident = { present: false };
        }
        return this.repick();
    }

    /** Pick the adapter for the DME as identified and read the state. */
    async repick() {
        this._pick();
        await this._readBack();
        return this.state;
    }

    _pick() {
        const p = adapters.pick(this.source, this.ident);
        this.adapter = p.adapter; this.real = p.real; this.blocked = !!p.blocked; this.pickReason = p.reason;
    }

    async _readBack() {
        const sends = this._sends;
        try {
            const r = await this.adapter.read(this.link);
            if (this.mhdFlap && this._sends !== sends) return;       // kept for the shared AutoFlap contract
            this.state.confirmed = (r && r.confirmed) || 'UNKNOWN';
            if (this.real && this.link) this.state.comm = this.link.available ? 'OK' : 'NONE';
        } catch (e) {
            this.state.confirmed = 'UNKNOWN';
        }
    }

    /**
     * User picked a mode. This is the only path that may send a command. For a real
     * (car) adapter the send is still gated inside the adapter (armed + matched);
     * a blocked real command surfaces as an error, never as a success.
     */
    async setMode(mode) {
        if (MODES.indexOf(mode) < 0) return this.state;
        // one flap command at a time (a second would share its reply); OEM hands the flap
        // back to the car, so it is never dropped: it goes right after the command in flight
        if (this.state.busy) {
            // OEM shows as picked at once (the screen says it was taken) and goes right after;
            // pressed after a disarm it is not queued (the disarm waits for this command only)
            if (mode === 'OEM' && this.armedSetting) { this._oemQueued = true; this.state.requested = 'OEM'; this.state.error = null; }
            return this.state;
        }
        let landed;
        this._flight = new Promise((r) => { landed = r; });
        try { return await this._send(mode); } finally { landed(); }
    }

    async _send(mode) {
        this.state.requested = mode;
        this.state.accepted = null;
        this.state.error = null;
        this.state.busy = true;
        this._sends++;
        this.state.confirmed = this.real ? 'UNKNOWN' : this.state.confirmed;  // real: unknown until read back
        try {
            const action = mode === 'OEM' ? 'oem' : (mode === 'CLOSED' ? 'closed' : 'open');
            const fn = this.adapter[action] || this.adapter.oem;
            const r = await fn.call(this.adapter, this.link);
            this.state.accepted = !!(r && r.accepted);
            this.state.confirmed = (r && r.confirmed) || 'UNKNOWN';
            if (!this.state.accepted) this.state.error = (r && r.detail) || null;   // no generic nag on screen
            this.log.info('mode ' + mode + ' -> accepted=' + this.state.accepted + ' confirmed=' + this.state.confirmed + ' (' + ((r && r.detail) || '') + ')');
        } catch (e) {
            this.state.accepted = false;
            // A real safety block is worth showing; anything else (timeout / no answer /
            // car asleep / ignition off) stays silent. Nothing actuated anyway.
            this.state.error = e && e.blocked ? 'real control blocked: ' + e.message : null;
            if (!(e && e.blocked)) this.state.comm = 'NONE';
            this.log.warn('setMode ' + mode + ': ' + String(e && e.message || e));
        } finally {
            this.state.busy = false;
        }
        if (this._oemQueued) { this._oemQueued = false; return this.setMode('OEM'); }
        // a real adapter that can read back: confirm a moment later (no assumption)
        if (this.real && this.adapter.read) { try { await this._readBack(); } catch (e) { /* ignore */ } }
        return this.state;
    }

    view() {
        return {
            requested: this.state.requested,
            accepted: this.state.accepted,
            confirmed: this.state.confirmed,
            comm: this.state.comm,
            busy: this.state.busy,
            error: this.state.error,
            simulated: this.simulated,
            blocked: !!this.blocked,
            source: this.source,
            adapterName: this.adapter.name,
            pickReason: this.pickReason,
            dme: this.ident && this.ident.present ? (this.ident.sgbdIndex || this.ident.vin || 'detected') : null,
            modes: this.availableModes(),
        };
    }
}

module.exports = { Controller, MODES, REFRESH_KEYS };
