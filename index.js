import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    Browsers,
} from '@whiskeysockets/baileys';
import pino from 'pino';

const PHONE_NUMBER = '94767762379';
const OMDB_API_KEY = process.env.OMDB_API_KEY;

const logger = pino({ level: 'silent' });

async function searchMovie(title) {
    try {
        const url = `https://www.omdbapi.com/?t=${encodeURIComponent(title)}&apikey=${OMDB_API_KEY}`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.Response === 'False') return null;
        const query = encodeURIComponent(data.Title);
        return {
            title: data.Title,
            year: data.Year,
            poster: data.Poster && data.Poster !== 'N/A' ? data.Poster : null,
            baiscopeLink: `https://baiscopelk.com/?s=${query}`,
            cinesubLink: `https://cinesub.lk/?s=${query}`,
        };
    } catch (err) {
        console.error('[searchMovie]', err.message);
        return null;
    }
}

async function handleMessage(sock, from, text) {
    const lower = text.toLowerCase().trim();
    console.log(`[handle] from=${from} text="${text}"`);

    if (lower === 'help') {
        await sock.sendMessage(from, {
            text: '🎬 I am your Movie Search Bot! Send me any movie name to get its poster and subtitle links from BaiscopeLK and CineSub.'
        });
        return;
    }

    await sock.sendMessage(from, { text: '🔍 Searching...' });
    const movie = await searchMovie(text);
    console.log(`[search] ${movie ? movie.title : 'not found'}`);

    if (!movie) {
        await sock.sendMessage(from, { text: '❌ Movie not found. Please check the title and try again.' });
        return;
    }

    const caption = [
        `🎬 *${movie.title}*`,
        `📅 *Year:* ${movie.year}`,
        ``,
        `──────────────────`,
        `📥 *Sinhala Subtitles*`,
        `──────────────────`,
        `🇱🇰 *BaiscopeLK*`,
        movie.baiscopeLink,
        ``,
        `🎞️ *CineSub*`,
        movie.cinesubLink,
        `──────────────────`,
    ].join('\n');

    if (movie.poster) {
        await sock.sendMessage(from, { image: { url: movie.poster }, caption });
    } else {
        await sock.sendMessage(from, { text: caption });
    }
}

let isConnecting = false;

async function startBot() {
    if (isConnecting) return;
    isConnecting = true;

    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    const { version, isLatest } = await fetchLatestBaileysVersion();
    console.log(`[init] Baileys v${version.join('.')} isLatest=${isLatest}`);

    const sock = makeWASocket({
        version,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        logger,
        browser: Browsers.ubuntu('Chrome'),
        printQRInTerminal: false,
        syncFullHistory: false,
        getMessage: async () => ({ conversation: '' }),
    });

    sock.ev.on('creds.update', saveCreds);

    let pairingCodeRequested = false;

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        console.log(`[connection.update]`, JSON.stringify({ connection, qr: !!qr }));

        if (qr && !sock.authState.creds.registered && !pairingCodeRequested) {
            pairingCodeRequested = true;
            try {
                const code = await sock.requestPairingCode(PHONE_NUMBER);
                console.log('\n================================');
                console.log(`  PAIRING CODE: ${code}`);
                console.log('================================\n');
            } catch (err) {
                console.error('[pairing]', err.message);
            }
        }

        if (connection === 'close') {
            isConnecting = false;
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            console.log(`[connection] closed code=${statusCode} reconnect=${shouldReconnect}`);
            if (shouldReconnect) {
                setTimeout(startBot, 3000);
            } else {
                console.log('[connection] logged out — delete auth_info and restart.');
            }
        } else if (connection === 'open') {
            isConnecting = false;
            console.log('[connection] open ✅');
        }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        console.log(`[upsert] type=${type} count=${messages.length}`);

        for (const msg of messages) {
            const fromMe = msg.key.fromMe;
            const jid = msg.key.remoteJid;
            const hasContent = !!msg.message;
            console.log(`[msg] fromMe=${fromMe} jid=${jid} hasContent=${hasContent}`);

            if (!msg.message) continue;
            if (jid === 'status@broadcast') continue;
            if (fromMe) continue;

            const from = jid;
            const text = (
                msg.message.conversation ||
                msg.message.extendedTextMessage?.text ||
                ''
            ).trim();

            console.log(`[text] "${text}"`);
            if (!text) continue;

            try {
                await handleMessage(sock, from, text);
            } catch (err) {
                console.error('[handler error]', err.message);
            }
        }
    });
}

startBot();
