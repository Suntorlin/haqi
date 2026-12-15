import { join } from 'node:path'
import { createPracticeShare } from '../../hub/src/companion/practiceShare'
import { macSpeech, previewHub } from '../../hub/src/companion/preview'

function need(key: string) {
    const value = process.env[key]
    if (!value) throw Error('Missing practice setting: ' + key)
    return value
}

const port = Number(need('VOICE_PREVIEW_PORT'))
const labPort = Number(need('VOICE_LAB_PORT'))
const site = need('VOICE_SITE')
const keyFile = need('VOICE_LAB_SECRET')
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === labPort ||
    process.env.VOICE_HUB_SETTINGS || process.env.VOICE_HUB_PORT || process.env.VOICE_GEMINI_TRIAL_FILE ||
    !await Bun.file(join(site, 'companion.html')).exists()) throw Error('Invalid isolated practice configuration')
const { invite, expires } = await Bun.file(need('VOICE_INVITATION')).json()
const practice = previewHub(labPort, async () => (await Bun.file(keyFile).text()).trim())
const check = async (name: string) => {
    const response = await practice('/api/' + name, { method: 'GET', signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw Error('Practice check failed')
    return response.json()
}
const inventory = await check('machines')
const dictation = await check('voice/dictation')
if (!inventory || typeof inventory !== 'object' || !('machines' in inventory) ||
    !Array.isArray(inventory.machines) || inventory.machines.length ||
    !dictation || typeof dictation !== 'object' || !('available' in dictation) || dictation.available !== true) {
    throw Error('An isolated lab without machines and with its own dictation service is required')
}

const fetchPractice = createPracticeShare({
    origin: need('VOICE_ORIGIN'), site, practice, invite, expires,
    speak: process.platform === 'darwin' ? macSpeech : undefined
})
Bun.serve({ hostname: '127.0.0.1', port, maxRequestBodySize: 3 * 1024 * 1024, idleTimeout: 35, fetch: fetchPractice })
console.log('Practice invitation ready')
