const b4a = require('b4a')
const safetyCatch = require('safety-catch')

// The confirmation can get lost, and older peers don't send one. This is long enough for the peer's
// packets to arrive or time out
const CONFIRM_TIMEOUT = 30000

exports.clearRelayTimeout = clearRelayTimeout
exports.closeRelayConnection = closeRelayConnection
exports.confirmDirectUpgrade = confirmDirectUpgrade
exports.destroyRelayConnection = destroyRelayConnection

function clearRelayTimeout(connectionOrHandshake) {
  clearTimeout(connectionOrHandshake.relayTimeout)
  connectionOrHandshake.relayTimeout = null
}

function closeRelayConnection(connectionOrHandshake) {
  const socket = resetRelayConnection(connectionOrHandshake)

  if (socket) socket.end()
}

// Packets that got lost on the relay are resent through it, also after the switch, so keep it open
// until both sides are done with it
function confirmDirectUpgrade(connectionOrHandshake, rawStream, remoteChanging) {
  // After the switch the firewall hook counts what still comes in through the relay
  const directPackets = () => rawStream.packetsReceived - connectionOrHandshake.relayPackets
  const before = directPackets()
  let localDone = false
  let remoteDone = false

  const interval = setInterval(() => {
    if (directPackets() > before) remoteDone = true
    closeMaybe()
  }, CONFIRM_TIMEOUT)
  interval.unref()

  const cleanup = () => {
    clearInterval(interval)
    rawStream.off('message', onmessage)
    rawStream.off('close', cleanup)
  }

  function closeMaybe() {
    if (!localDone || !remoteDone) return

    cleanup()
    closeRelayConnection(connectionOrHandshake)
  }

  function onmessage(data) {
    if (data.byteLength > 0) return

    remoteDone = true
    closeMaybe()
  }

  const confirm = () => {
    localDone = true

    // Tell the peer that everything we sent through the relay has arrived. A raw UDX message makes it
    // observe the direct path without writing application data into the secret stream.
    if (rawStream.trySend) rawStream.trySend(b4a.alloc(0))

    closeMaybe()
  }

  rawStream.on('message', onmessage)
  rawStream.on('close', cleanup)

  if (!remoteChanging) {
    confirm()
    return
  }

  remoteChanging.then(confirm).catch(safetyCatch)
}

function destroyRelayConnection(connectionOrHandshake) {
  const socket = resetRelayConnection(connectionOrHandshake)

  if (socket) socket.destroy()
}

function resetRelayConnection(connectionOrHandshake) {
  if (connectionOrHandshake.relayTimeout) clearRelayTimeout(connectionOrHandshake)

  const socket = connectionOrHandshake.relaySocket
  // Drop relay references so the app connection no longer keeps relay state alive.
  connectionOrHandshake.relayToken = null
  connectionOrHandshake.relaySocket = null
  connectionOrHandshake.relayClient = null

  return socket
}
