// Asks for a branch, runs the configured `wt new` alias from the focused
// pane's folder (or `wt switch --create` if absent) and opens a space on
// the new checkout. Worktrunk handles the path, base branch and creation
// hooks. Two ways in:
// - `mod.open:worktrunk` (a key or the command palette): opens as the dialog;
// - a layout block: draws a tab-bar button that opens the dialog.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, focused, exec } from "herdr";

export default class Worktrunk extends View {
  init(_props, cx) {
    this.overlay = props()?.overlay ?? null;
    if (this.overlay) this.initDialog(cx);
  }

  initDialog(cx) {
    const f = focused();
    this.cwd = f?.cwd ?? null;
    this.machine = spaces().find((s) => s.id === f?.space)?.machine ?? null;
    this.repo = undefined; // undefined: looking, null: not usable here
    this.busy = false;
    this.error = "";
    this.text = "";
    this.input = InputState.new({ value: "", placeholder: "branch name" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.spawn(async (cx) => {
      try {
        // Worktrunk runs on this Mac; it can't create a checkout on another machine.
        if (this.machine) throw new Error(`This space is on ${this.machine}; only local repos are supported.`);
        if (!this.cwd) throw new Error("The focused pane has no folder.");
        const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: this.cwd });
        if (r.code !== 0) throw new Error(`${this.cwd} is not in a git repository.`);
        this.repo = r.stdout.trim().split("/").pop();
      } catch (e) {
        this.repo = null;
        this.error = String(e.message ?? e);
      }
      cx.notify();
      // The input only mounts once the repo is known; focus it after that frame.
      if (this.repo) cx.timer.after(100, () => this.input.focus());
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  go(cx) {
    const branch = this.text.trim();
    if (this.busy || !this.repo) return;
    if (!branch) { this.error = "Type a branch name."; return cx.notify(); }
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const alias = await exec("wt", ["config", "alias", "show", "new"], { cwd: this.cwd });
        const command = alias.code === 0 ? ["--yes", "new"] : ["switch", "--create"];
        // The alias forwards these flags to `wt switch`: JSON keeps the path
        // on stdout and hook diagnostics on stderr. --yes also precedes the
        // alias to skip its own approval prompt if the project defines one.
        const r = await exec("wt", [...command, branch, "--yes", "--format=json", "--no-cd"], { cwd: this.cwd, timeout: 600_000 });
        const path = r.code === 0 ? JSON.parse(r.stdout).path : null;
        if (r.code !== 0 || !path) {
          throw new Error((r.stderr || r.stdout).trim() || `Worktrunk exited with ${r.code} without a worktree path.`);
        }
        run("space.new", { folder: path, machine: "" });
        this.close();
      } catch (e) {
        this.error = String(e.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    if (!this.overlay) {
      // Sits beside the shipped `tabs` block, so it copies that bar's
      // background and bottom border to read as one strip.
      return h_flex().size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(h_flex().id("new-worktrunk-worktree").h(26).px(8).gap(6).flex_none().items_center().rounded(6)
          .text_size(12).bg(t.chrome).text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          // The block is a window-drag area; keep presses on the button.
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => run("mod.open", { name: "worktrunk" }))
          .child(svg("mods/worktrunk/worktree.svg").size(14))
          .child("Worktree"));
    }
    const ready = Boolean(this.repo);
    return v_flex()
      .id("worktrunk")
      .track_focus(this.handle)
      .on_key_down((e) => { if (e.key === "escape") this.close(); })
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(`New worktree${ready ? ` of ${this.repo}` : ""}`))
      .when(this.repo === undefined, (el) => el.child(div().text_color(t.muted).child("…")))
      .when(ready, (el) =>
        el.child(div().text_color(t.muted).child("Creates a worktree from the default branch using your Worktrunk hooks."))
          .child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1).border_color(t.accent).bg(t.background).text_color(t.foreground)),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .gap(6)
          .text_size(11)
          .text_color(t.dim)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "working…" : ready ? "↵ create · esc cancel" : "esc close"),
      );
  }
}
