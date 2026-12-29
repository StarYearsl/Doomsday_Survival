export const MAX_PLAYERS = 6;
export const TICK_MS = 50;
export const DELTA_PROTOCOL = "delta-v1";
export const CHAT_HISTORY = 12;

export const Phase = {
  LOBBY: "lobby",
  COUNTDOWN: "countdown",
  PLAYING: "playing",
  ENDED: "ended",
};

export const ClientMsg = {
  CRAFT: "craft",
  RECYCLE: "recycle",
  PICKUP: "pickup",
  ATTACK: "attack",
  SOCIAL: "social",
  BUILD: "build",
  SKILL: "skill",
  ORDER: "order",
  REVIVE: "revive",
  JOIN: "join",
  RESYNC: "resync",
  SELECT_IDENTITY: "selectIdentity",
  OPEN_CHEST: "openChest",
  MOVE: "move",
  INTERACT: "interact",
  USE_ITEM: "useItem",
  EQUIP: "equip",
  UNEQUIP: "unequip",
  CHAT: "chat",
  RESTART: "restart",
};

export const ServerMsg = {
  WELCOME: "welcome",
  LOBBY: "lobby",
  CHEST: "chest",
  START: "start",
  SNAPSHOT: "snapshot",
  DELTA: "delta",
  CHAT: "chat",
  ERROR: "error",
  ENDED: "ended",
};

export const EquipSlot = {
  HELMET: "helmet",
  ARMOR: "armor",
  LEGS: "legs",
  BOOTS: "boots",
  MAIN: "mainHand",
  OFF: "offHand",
};

export const BUILD = {
  wall: {name:"木墙", cost:2},
  tent: {name:"营地帐篷", cost:6},
  remove: {name:"拆除", cost:0},
  upgrade: {name:"住所升级", cost:5}
};
export const STATS = {strength:"力量", agility:"敏捷", vision:"目光"};
export const CAPACITY = 20;
