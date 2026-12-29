// The game mutates inventory stacks, equipment, walls and other objects in
// place. Keep their serialized values, never references into the simulation.
function diff(fields, previous) {
  const values = {};
  let patch = null;
  for (const key of Object.keys(fields)) {
    const value = fields[key];
    values[key] = value && typeof value === "object" ? JSON.stringify(value) : value;
    if (previous && previous[key] !== values[key]) {
      (patch ??= {})[key] = value ?? null;
    }
  }
  return { values, patch };
}

function diffRows(rows, previous = []) {
  const values = [];
  let changed = previous.length !== rows.length;
  const patch = rows.map((row, index) => {
    const old = previous[index];
    const entry = diff(row, old);
    values.push(entry.values);
    if (entry.patch || !old) changed = true;
    return old?.id === row.id ? entry.patch : row;
  });
  return { values, patch: changed ? patch : null };
}

// All players start together and WebSockets preserve order. One baseline
// per match is sufficient, even with a mix of full and incremental clients.
export function createDeltaEncoder() {
  let last;
  // Chat already travels as an ordered, immediate event. Only a full
  // snapshot needs the history, never repeat it in the following delta.
  return ({tick, changes, players, monsters, chat, ...fields}) => {
    const header = diff(fields, last?.fields);
    const people = diffRows(players, last?.players);
    const mobs = diffRows(monsters, last?.monsters);
    const previous = last;
    last = { tick, fields: header.values, players: people.values, monsters: mobs.values };
    if (!previous) return null;
    // Terrain changes are one-shot events. Always include the empty object
    // too, so the receiver cannot replay the preceding tick's edits.
    const delta = { baseTick: previous.tick, tick, changes, ...header.patch };
    if (people.patch) delta.players = people.patch;
    if (mobs.patch) delta.monsters = mobs.patch;
    return delta;
  };
}
