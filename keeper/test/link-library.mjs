// Links a Foundry artifact's library placeholders. ProtectionManager calls PriceSourcePicker (an external library), so its
// bytecode carries placeholders until the library is deployed and its address is written in. The e2e tests use this.

/** Names of the libraries an artifact needs, as Foundry lists them under bytecode.linkReferences. */
export function libraryNames(artifact) {
  return Object.values(artifact.bytecode.linkReferences ?? {}).flatMap((refs) => Object.keys(refs));
}

/** The artifact's bytecode with every placeholder of the given libraries (name -> deployed address) replaced. */
export function linkBytecode(artifact, libs) {
  let hex = artifact.bytecode.object.replace(/^0x/, '');
  for (const [name, address] of Object.entries(libs)) {
    for (const refs of Object.values(artifact.bytecode.linkReferences ?? {})) {
      for (const ref of refs[name] ?? []) {
        // a placeholder and an address both take 20 bytes, so the offsets of the other placeholders do not move
        hex = hex.slice(0, ref.start * 2) + address.slice(2).toLowerCase() + hex.slice((ref.start + ref.length) * 2);
      }
    }
  }
  if (hex.includes('__$')) throw new Error('an unlinked library placeholder is left in the bytecode');
  return `0x${hex}`;
}
