import type { Action, Settings } from "../types";
import type { FlightControls } from "../physics/flight";
import { clamp, damp } from "../core/math";

const ONE_SHOT: Action[] = ["view", "map", "pause", "guide", "fullscreen", "theme", "gear", "mute", "missile", "target", "flares", "formation", "controls"];

/** Values written directly by the React touch controls (never through React state). */
export interface TouchState {
  pitch: number;
  roll: number;
  yaw: number;
  /** Absolute throttle while the slider is held, else null. */
  throttle: number | null;
  afterburner: boolean;
  active: boolean;
  /** Held buttons on the touch layer (gun trigger, radio). */
  fire: boolean;
  radio: boolean;
}

/**
 * Merges keyboard, mouse-flight, gamepad, touch and tilt into one FlightControls object.
 * Digital keys are ramped so they feel analog; the throttle is a persistent lever.
 */
export class Input {
  readonly controls: FlightControls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, afterburner: false };
  readonly touch: TouchState = { pitch: 0, roll: 0, yaw: 0, throttle: null, afterburner: false, active: false, fire: false, radio: false };
  /** Flight inputs are read only while flying. */
  flightEnabled = false;
  /** One-shot actions are emitted only while in a run (playing or paused). */
  actionsEnabled = false;
  onAction: (a: Action) => void = () => {};
  /** Set while the settings screen captures a key for rebinding. */
  capturing = false;
  lastDevice: "keyboard" | "touch" | "gamepad" = "keyboard";

  private keys = new Set<string>();
  private codeToActions = new Map<string, Action[]>();
  private keyAxes = { pitch: 0, roll: 0, yaw: 0 };
  private mouse = { x: 0, y: 0, down: false, wheel: 0 };
  private tilt = { beta: 0, gamma: 0, has: false, b0: 0, g0: 0, calibrated: false };
  private padPrev: boolean[] = [];
  /** Held actions from the gamepad. */
  private padHeld = new Set<Action>();
  private settings: Settings | null = null;
  private target: Window | null = null;

  applySettings(s: Settings): void {
    this.settings = s;
    this.codeToActions.clear();
    for (const [action, codes] of Object.entries(s.bindings) as Array<[Action, string[]]>) {
      for (const code of codes) {
        const list = this.codeToActions.get(code) ?? [];
        list.push(action);
        this.codeToActions.set(code, list);
      }
    }
  }

  attach(win: Window): void {
    this.target = win;
    win.addEventListener("keydown", this.onKeyDown);
    win.addEventListener("keyup", this.onKeyUp);
    win.addEventListener("blur", this.onBlur);
    win.addEventListener("pointermove", this.onPointerMove);
    win.addEventListener("pointerdown", this.onPointerDown);
    win.addEventListener("pointerup", this.onPointerUp);
    win.addEventListener("wheel", this.onWheel, { passive: true });
    win.addEventListener("deviceorientation", this.onOrientation);
  }

  detach(): void {
    const win = this.target;
    if (!win) return;
    win.removeEventListener("keydown", this.onKeyDown);
    win.removeEventListener("keyup", this.onKeyUp);
    win.removeEventListener("blur", this.onBlur);
    win.removeEventListener("pointermove", this.onPointerMove);
    win.removeEventListener("pointerdown", this.onPointerDown);
    win.removeEventListener("pointerup", this.onPointerUp);
    win.removeEventListener("wheel", this.onWheel);
    win.removeEventListener("deviceorientation", this.onOrientation);
    this.target = null;
  }

  // Setters used by the React layer (keeps writes to this mutable object out of component code).
  setStick(roll: number, pitch: number, active: boolean): void {
    this.touch.roll = roll;
    this.touch.pitch = pitch;
    this.touch.active = active;
  }
  setTouchYaw(v: number): void { this.touch.yaw = v; }
  setTouchThrottle(v: number | null): void { this.touch.throttle = v; }
  setTouchAfterburner(on: boolean): void { this.touch.afterburner = on; }
  setTouchFire(on: boolean): void { this.touch.fire = on; }
  setTouchRadio(on: boolean): void { this.touch.radio = on; }
  resetTouch(): void { this.setStick(0, 0, false); this.touch.yaw = 0; this.touch.throttle = null; this.touch.afterburner = false; this.touch.fire = false; this.touch.radio = false; }
  /** Fires a one-shot action as if its key was pressed (touch buttons). */
  trigger(a: Action): void { if (this.actionsEnabled) this.onAction(a); }
  setCapturing(on: boolean): void { this.capturing = on; }
  setActionsEnabled(on: boolean): void { this.actionsEnabled = on; }

  /** iOS requires an explicit permission prompt from a user gesture. */
  static async requestTiltPermission(): Promise<boolean> {
    const D = (globalThis as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (D && typeof D.requestPermission === "function") {
      try { return (await D.requestPermission()) === "granted"; } catch { return false; }
    }
    return typeof window !== "undefined" && "DeviceOrientationEvent" in window;
  }

  calibrateTilt(): void {
    this.tilt.calibrated = false;
  }

  /** Resets transient state when a run starts. */
  reset(throttle: number): void {
    this.controls.pitch = this.controls.roll = this.controls.yaw = 0;
    this.controls.throttle = throttle;
    this.controls.afterburner = false;
    this.keyAxes.pitch = this.keyAxes.roll = this.keyAxes.yaw = 0;
    this.keys.clear();
    this.tilt.calibrated = false;
  }

  private isTyping(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.capturing || this.isTyping(e)) return;
    this.lastDevice = "keyboard";
    const actions = this.codeToActions.get(e.code);
    if (!actions) return;
    if (this.flightEnabled || this.actionsEnabled) e.preventDefault();
    this.keys.add(e.code);
    if (e.repeat || !this.actionsEnabled) return;
    for (const a of actions) if (ONE_SHOT.includes(a)) this.onAction(a);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onBlur = () => {
    this.keys.clear();
    this.mouse.down = false;
    this.padHeld.clear();
  };

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
  };
  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse") {
      if (e.button === 0 && (e.target as HTMLElement)?.tagName === "CANVAS") this.mouse.down = true;
    } else this.lastDevice = "touch";
  };
  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button === 0) this.mouse.down = false;
  };
  private onWheel = (e: WheelEvent) => {
    if (this.flightEnabled && this.settings?.mouseFlight) this.mouse.wheel += Math.sign(e.deltaY);
  };
  private onOrientation = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    this.tilt.beta = e.beta;
    this.tilt.gamma = e.gamma;
    this.tilt.has = true;
  };

  private held(action: Action): boolean {
    const codes = this.settings?.bindings[action];
    if (!codes) return false;
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /** Is a held action (gun trigger, radio, intercom) down on any device? */
  isHeld(action: "fire" | "radio" | "intercom"): boolean {
    if (this.held(action) || this.padHeld.has(action)) return true;
    if (action === "fire") return this.touch.fire;
    if (action === "radio") return this.touch.radio;
    return false;
  }

  update(dt: number): void {
    const s = this.settings;
    const c = this.controls;
    if (!s || !this.flightEnabled) {
      c.pitch = c.roll = c.yaw = 0;
      c.afterburner = false;
      return;
    }
    const inv = s.invertY ? -1 : 1;

    // keyboard with analog-like ramps (faster return to centre)
    const ramp = (cur: number, target: number) => cur + (target - cur) * damp(target === 0 ? 9 : 4.5, dt);
    const kp = (this.held("pitchUp") ? 1 : 0) - (this.held("pitchDown") ? 1 : 0);
    const kr = (this.held("rollRight") ? 1 : 0) - (this.held("rollLeft") ? 1 : 0);
    const ky = (this.held("yawRight") ? 1 : 0) - (this.held("yawLeft") ? 1 : 0);
    this.keyAxes.pitch = ramp(this.keyAxes.pitch, kp);
    this.keyAxes.roll = ramp(this.keyAxes.roll, kr);
    this.keyAxes.yaw = ramp(this.keyAxes.yaw, ky);
    let pitch = this.keyAxes.pitch * inv, roll = this.keyAxes.roll, yaw = this.keyAxes.yaw;
    let throttleRate = (this.held("throttleUp") ? 0.5 : 0) - (this.held("throttleDown") ? 0.5 : 0);
    let ab = this.held("afterburner");

    // mouse flight: offset from screen centre is the stick
    if (s.mouseFlight && this.lastDevice === "keyboard") {
      const dz = (v: number) => (Math.abs(v) < 0.04 ? 0 : (v - Math.sign(v) * 0.04) / 0.96);
      roll += clamp(dz(this.mouse.x) * 1.6, -1, 1);
      pitch += clamp(-dz(this.mouse.y) * 1.6, -1, 1) * inv;
      if (this.mouse.down) ab = true;
      if (this.mouse.wheel) {
        c.throttle = clamp(c.throttle - this.mouse.wheel * 0.05, 0, 1);
        this.mouse.wheel = 0;
      }
    }

    // gamepad (standard mapping)
    if (s.gamepad && typeof navigator !== "undefined" && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (const p of pads) {
        if (!p || p.mapping !== "standard") continue;
        const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
        const lx = dz(p.axes[0] ?? 0), ly = dz(p.axes[1] ?? 0), rx = dz(p.axes[2] ?? 0);
        if (lx || ly || rx || p.buttons.some((b) => b.pressed)) this.lastDevice = "gamepad";
        roll += lx;
        pitch += ly * inv; // stick back (down) = nose up
        yaw += rx;
        throttleRate += ((p.buttons[7]?.value ?? 0) - (p.buttons[6]?.value ?? 0)) * 0.6;
        if (p.buttons[0]?.pressed) ab = true;
        const edges: Array<[number, Action]> = [[3, "view"], [9, "pause"], [1, "gear"], [2, "map"], [8, "guide"], [4, "missile"], [12, "target"], [13, "flares"], [14, "formation"], [10, "controls"]];
        for (const [bi, action] of edges) {
          const pressed = !!p.buttons[bi]?.pressed;
          if (pressed && !this.padPrev[bi] && this.actionsEnabled) this.onAction(action);
          this.padPrev[bi] = pressed;
        }
        // held: right bumper fires the gun, d-pad right keys the radio
        const hold = (bi: number, a: Action) => { if (p.buttons[bi]?.pressed) this.padHeld.add(a); else this.padHeld.delete(a); };
        hold(5, "fire");
        hold(15, "radio");
        break;
      }
    }

    // touch (joystick / drag pad), written directly by the touch layer
    const t = this.touch;
    if (t.active || t.throttle !== null || t.afterburner) {
      roll += t.roll;
      pitch += t.pitch * inv;
      yaw += t.yaw;
      if (t.throttle !== null) c.throttle = t.throttle;
      if (t.afterburner) ab = true;
    }

    // tilt steering
    if (s.touch.steer === "tilt" && this.tilt.has) {
      const angle = typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : 0;
      let tr: number, tp: number;
      if (angle === 90) { tr = this.tilt.beta; tp = -this.tilt.gamma; }
      else if (angle === 270 || angle === -90) { tr = -this.tilt.beta; tp = this.tilt.gamma; }
      else { tr = this.tilt.gamma; tp = this.tilt.beta; }
      if (!this.tilt.calibrated) { this.tilt.b0 = tr; this.tilt.g0 = tp; this.tilt.calibrated = true; }
      const sens = s.touch.sensitivity;
      roll += clamp(((tr - this.tilt.b0) / 28) * sens, -1, 1);
      pitch += clamp(((tp - this.tilt.g0) / 22) * sens, -1, 1) * inv;
    }

    c.pitch = clamp(pitch * s.sensitivity.pitch, -1, 1);
    c.roll = clamp(roll * s.sensitivity.roll, -1, 1);
    c.yaw = clamp(yaw * s.sensitivity.yaw, -1, 1);
    c.throttle = clamp(c.throttle + throttleRate * dt, 0, 1);
    if (ab) c.throttle = 1;
    c.afterburner = ab;
  }
}
