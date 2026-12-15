import { join } from 'node:path'
import { createPreview, macSpeech, previewHub, previewLogin, readVoiceTrial } from '../../hub/src/companion/preview'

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
if (test && process.env.VOICE_GEMINI_TRIAL_FILE) throw Error('Trial requires owner-only access')

const proxy = createPreview({
    origin, site,
    mateSharesHub: process.env.VOICE_MATE_SAME_HUB === '1',
    socket: need('HAQI_COMPANION_SOCKET'),
    login: previewLogin(need('VOICE_ACCESS_ISSUER'), need('VOICE_ACCESS_AUDIENCE'), need('VOICE_OWNER'), test),
    personal: previewHub(personal, async () => {
        const settings = await Bun.file(credential).json()
        if (typeof settings.cliApiToken !== 'string' || !settings.cliApiToken) throw Error('Sign in first')
        return settings.cliApiToken
    }),
    practice: lab ? previewHub(lab, async () => (await Bun.file(need('VOICE_LAB_SECRET')).text()).trim()) : undefined,
    speak: process.platform === 'darwin' ? macSpeech : undefined,
    trial: await readVoiceTrial(process.env.VOICE_GEMINI_TRIAL_FILE)
})
Bun.serve({ hostname: '127.0.0.1', port, maxRequestBodySize: 8 * 1024 * 1024, idleTimeout: 35, fetch: proxy })
console.log('Voice preview ready')
