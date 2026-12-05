import { describe, expect, it } from "vitest";
import { configPath } from "../src/config.js";
import type { Io } from "../src/io.js";

const io = (platform: NodeJS.Platform, env: Record<string, string>, homedir = "/home/ana"): Io =>
  ({ platform, env, homedir }) as unknown as Io;

describe("configPath", () => {
  it("usa ~/.config/pinga por padrão", () => {
    expect(configPath(io("linux", {}))).toBe("/home/ana/.config/pinga/config.json");
    expect(configPath(io("darwin", {}))).toBe("/home/ana/.config/pinga/config.json");
  });

  it("respeita XDG_CONFIG_HOME absoluto e ignora o relativo", () => {
    expect(configPath(io("linux", { XDG_CONFIG_HOME: "/xdg" }))).toBe("/xdg/pinga/config.json");
    expect(configPath(io("linux", { XDG_CONFIG_HOME: "relativo" }))).toBe("/home/ana/.config/pinga/config.json");
  });

  it("usa %APPDATA%\\pinga no Windows", () => {
    expect(configPath(io("win32", { APPDATA: "C:\\Users\\Ana\\AppData\\Roaming" }, "C:\\Users\\Ana"))).toBe(
      "C:\\Users\\Ana\\AppData\\Roaming\\pinga\\config.json",
    );
  });

  it("PINGA_CONFIG_DIR vence tudo", () => {
    expect(configPath(io("linux", { PINGA_CONFIG_DIR: "/tmp/x", XDG_CONFIG_HOME: "/xdg" }))).toBe("/tmp/x/config.json");
  });
});
