const stage=makeStage(document.getElementById('stage'),true)
window.bridge.receive(message=>stage.set(message))
