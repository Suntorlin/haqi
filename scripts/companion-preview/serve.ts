import { join } from 'node:path'
import { createPreview, previewHub, previewLogin, readVoiceKey, readVoiceTrial } from '../../hub/src/companion/preview'
import { macSpeaker } from './speech'
import { localDictation } from './dictation'
import { primeVoiceModel } from '../../hub/src/web/routes/companionChat'
import { BrainDesk, hubBrainPort } from '../../hub/src/companion/brain'

/** Private sidecar. No identity, API keys or hostnames are built into the site. */
function need(key: string) {
    const value = process.env[key]
    if (!value) throw Error('Missing preview setting: ' + key)
    return value
}

const port = Number(need('VOICE_PREVIEW_PORT'))
const personal = Number(need('VOICE_HUB_PORT'))
const lab = Number(process.env.VOICE_LAB_PORT)
const credential = need('VOICE_HUB_SETTINGS')
const test = process.env.VOICE_TEST_FILE ? await Bun.file(process.env.VOICE_TEST_FILE).json() as {
    identity: string; proof: string; expires: number
} : undefined
const origin = need('VOICE_ORIGIN')
if ((!/^https:\/\/[a-z0-9.-]+$/.test(origin) && origin !== 'http://127.0.0.1:' + port) || !Number.isSafeInteger(port) || !Number.isSafeInteger(personal) ||
    port === personal || lab === personal || lab === port) throw Error('Invalid preview ports or origin')

const site = need('VOICE_SITE')
if (!await Bun.file(join(site, 'companion.html')).exists()) throw Error('Missing companion build')
if (test && (process.env.VOICE_GEMINI_TRIAL_FILE || process.env.VOICE_GEMINI_KEY_FILE)) throw Error('Gemini requires owner-only access')
if (process.env.VOICE_GEMINI_TRIAL_FILE && process.env.VOICE_GEMINI_KEY_FILE) throw Error('Set either a trial file or a key file, not both')

const socket = need('HAQI_COMPANION_SOCKET')
const personalHub = previewHub(personal, async () => {
    const settings = await Bun.file(credential).json()
    if (typeof settings.cliApiToken !== 'string' || !settings.cliApiToken) throw Error('Sign in first')
    return settings.cliApiToken
})
// Optional: the HAQI employee whose main session is 小哈's brain. Without it the brain room stays off.
const brainEmployee = process.env.VOICE_BRAIN_EMPLOYEE
const proxy = createPreview({
    origin, site,
    mateSharesHub: process.env.VOICE_MATE_SAME_HUB === '1',
    socket,
    login: previewLogin(need('VOICE_ACCESS_ISSUER'), need('VOICE_ACCESS_AUDIENCE'), need('VOICE_OWNER'), test),
    personal: personalHub,
    brain: brainEmployee ? new BrainDesk(hubBrainPort(brainEmployee, personalHub)) : undefined,
    practice: lab ? previewHub(lab, async () => (await Bun.file(need('VOICE_LAB_SECRET')).text()).trim()) : undefined,
    speak: process.platform === 'darwin' ? macSpeaker(process.env.VOICE_SPEECH_HELPER) : undefined,
    dictation: process.platform === 'darwin' ? localDictation(process.env.VOICE_ASR_PYTHON, process.env.VOICE_ASR_MODEL) : undefined,
    // A paid, long-lived key (VOICE_GEMINI_KEY_FILE) or a free trial that ends within 24 hours.
    trial: await readVoiceKey(process.env.VOICE_GEMINI_KEY_FILE) ?? await readVoiceTrial(process.env.VOICE_GEMINI_TRIAL_FILE)
})
Bun.serve({ hostname: '127.0.0.1', port, maxRequestBodySize: 8 * 1024 * 1024, idleTimeout: 35, fetch: proxy })
console.log('Voice preview ready')
// A cold or missing model must never block a local workbench lookup.
void primeVoiceModel(socket).catch(() => {})
