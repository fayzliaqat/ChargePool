const { concat, keccak256, toUtf8Bytes } = require("ethers");

function receiptFor(id, driver, version, energyWh, minutes) {
  return [
    "ChargePool receipt v1",
    id,
    driver.toLowerCase(),
    Number(version),
    Number(energyWh),
    Number(minutes)
  ];
}

function receiptHash(receipt) {
  return keccak256(toUtf8Bytes(JSON.stringify(receipt)));
}

function hashPair(a, b) {
  return keccak256(concat([a, b].sort()));
}

function buildTree(leaves) {
  if (!leaves.length) throw new Error("A batch needs settled receipts.");
  if (new Set(leaves).size !== leaves.length) throw new Error("Duplicate receipt in batch.");
  const layers = [leaves];
  while (layers.at(-1).length > 1) {
    const layer = layers.at(-1);
    const next = [];
    for (let i = 0; i < layer.length; i += 2) {
      next.push(layer[i + 1] ? hashPair(layer[i], layer[i + 1]) : layer[i]);
    }
    layers.push(next);
  }
  return {
    root: layers.at(-1)[0],
    proof(index) {
      const siblings = [];
      for (const layer of layers.slice(0, -1)) {
        if (layer[index ^ 1]) siblings.push(layer[index ^ 1]);
        index = Math.floor(index / 2);
      }
      return siblings;
    }
  };
}

module.exports = { receiptFor, receiptHash, buildTree };
