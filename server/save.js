import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { serialize, deserialize } from "node:v8";
import { tileAt } from "./world.js";
import { Phase } from "../shared/protocol.js";

// A single server owns this file. Preserve Maps and shared house/strike references.
export function persistence(game, file) {
  if (!file) return () => {};
  mkdirSync(dirname(file), {recursive:true});
  if (existsSync(file)) {
    const {version, state} = deserialize(readFileSync(file));
    if (version !== 1) throw new Error("Unsupported world save");
    if (state) {
      Object.assign(game, state);
      game.tile = (x,y) => tileAt(game.world,x,y);
      for (const p of game.players.values()) if (p.connected) game.removePlayer(p.id);
    }
  }
  return () => {
    const {broadcast, random, tile, ...state} = game;
    if (state.world) state.world = {...state.world, terrain:new Map()};
    const active = game.phase === Phase.PLAYING;
    try {
      writeFileSync(file+".tmp", serialize({version:1,state:active ? state : null}), {mode:0o600});
      renameSync(file+".tmp", file);
    } catch (err) {
      console.error("World save failed", err);
    }
  };
}
