import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import Emusks from './emusks-local/index.js';

// --- CHARGER .ENV EN LOCAL (pas en prod Render) ---
// dotenv ne charge que si NODE_ENV !== 'production' ou si fichier existe
if (fs.existsSync(path.join(process.cwd(), '.env'))) {
    import('dotenv').then(({ config }) => config());
}

// --- GESTION DES CHEMINS (ES Modules) ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// --- LECTURE DE LA CONFIGURATION (YAML ou JSON) ---
// ⚠️ ORDRE DE PRIORITÉ : Env vars > config.yml > defaults
let configFromFile = {};
const configPaths = [
    path.join(__dirname, 'config.yml'),
    path.join(__dirname, 'config.yaml'),
    path.join(__dirname, '../config.yml'),
    path.join(process.cwd(), 'config.yml')
];

for (const configPath of configPaths) {
    try {
        if (fs.existsSync(configPath)) {
            const fileContents = fs.readFileSync(configPath, 'utf8');
            configFromFile = yaml.load(fileContents);
            console.log(`✅ Configuration chargée depuis : ${configPath}`);
            break;
        }
    } catch (e) {
        console.warn(`⚠️ Erreur lecture config ${configPath}: ${e.message}`);
    }
}

// --- CONFIGURATION FINALE (Env vars en priorité) ---
const API_SECRET = process.env.API_SECRET || configFromFile.api_secret || 'secret_par_defaut';
const PORT = process.env.PORT || configFromFile.port || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';

console.log('╔════════════════════════════════════════════╗');
console.log('║       🔧 Configuration du service          ║');
console.log('╠════════════════════════════════════════════╣');
console.log(`║  🌍 Environment: ${NODE_ENV.padEnd(24)}║`);
console.log(`║  🔐 API Secret: ${API_SECRET ? '✓ Configuré' : '✗ Manquant'.padEnd(21)}║`);
console.log(`║  🚀 Port: ${PORT.toString().padEnd(29)}║`);
console.log(`║  📁 Config file: ${Object.keys(configFromFile).length > 0 ? 'Loaded' : 'None'.padEnd(22)}║`);
console.log('╚════════════════════════════════════════════╝');
console.log('');

// --- INITIALISATION EXPRESS ---
const app = express();

// Middleware pour parser le JSON (avec limite augmentée)
app.use(express.json({ limit: '10mb' }));

// Logging des requêtes (seulement en dev)
if (NODE_ENV === 'development') {
    app.use((req, res, next) => {
        console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} from ${req.ip}`);
        next();
    });
}

// --- ENDPOINT DE SANTÉ (Health Check) ---
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        service: 'twitter-worker',
        timestamp: new Date().toISOString(),
        environment: NODE_ENV,
        uptime: process.uptime()
    });
});

// --- ENDPOINT RACINE ---
app.get('/', (req, res) => {
    res.json({
        service: 'Twitter Worker API',
        version: '1.0.0',
        endpoints: {
            health: 'GET /health',
            call: 'POST /api/twitter/call'
        },
        documentation: 'https://github.com/votre-repo/twitter-worker'
    });
});

// --- MIDDLEWARE DE SÉCURITÉ ---
const authMiddleware = (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).json({
            error: 'Non autorisé. Header Authorization manquant.',
            required: 'Bearer <API_SECRET>'
        });
    }

    const [scheme, token] = authHeader.split(' ');

    if (scheme !== 'Bearer' || token !== API_SECRET) {
        console.warn(`⚠️ Tentative d'accès non autorisé depuis ${req.ip}`);
        return res.status(401).json({
            error: 'Non autorisé. Clé API invalide.'
        });
    }

    next();
};

// Appliquer l'authentification uniquement sur les routes API
app.use('/api', authMiddleware);

// --- ENDPOINT PROXY DYNAMIQUE ---
app.post('/api/twitter/call', async (req, res) => {
    const { auth_token, proxy, domain, method, args } = req.body;

    // Validation des paramètres requis
    if (!auth_token) {
        return res.status(400).json({
            error: "auth_token requis.",
            hint: "Le token d'authentification Twitter est obligatoire."
        });
    }

    if (!domain || !method) {
        return res.status(400).json({
            error: "domain et method requis.",
            hint: "Exemple: domain='users', method='follow'"
        });
    }

    console.log(`📡 Requête reçue: ${domain}.${method}()`);

    let client = null;

    // ✅ CORRECTION CRITIQUE : startTime déclaré AVANT le try/catch
    let startTime = Date.now();

    try {
        // Initialisation du client Emusks
        client = new Emusks();

        // Connexion avec les paramètres fournis
        await client.login({
            auth_token,
            proxy,
            client: "web"
        });

        // Vérification que la méthode existe
        if (!client[domain] || typeof client[domain][method] !== 'function') {
            const availableDomains = Object.keys(client).filter(k => typeof client[k] === 'object');
            return res.status(400).json({
                error: `La méthode client.${domain}.${method}() n'existe pas.`,
                available_domains: availableDomains,
                hint: `Exemple: domain='users', method='getByUsername'`
            });
        }

        // Reset startTime juste avant l'exécution de l'action
        startTime = Date.now();

        // Exécution de la méthode avec spread operator pour les args
        const result = await client[domain][method](...(args || []));
        const duration = Date.now() - startTime;

        console.log(`✅ Succès: ${domain}.${method}() en ${duration}ms`);

        res.json({
            success: true,
            data: result,
            meta: {
                duration_ms: duration,
                timestamp: new Date().toISOString(),
                endpoint: `${domain}.${method}`
            }
        });

    } catch (error) {
        // ✅ CORRECTION : startTime est maintenant accessible dans catch
        const duration = Date.now() - startTime;

        console.error(`❌ [ERREUR] Action: ${domain}.${method}`);
        console.error(`   Message: ${error.message}`);
        console.error(`   Duration: ${duration}ms`);

        if (NODE_ENV === 'development') {
            console.error(error.stack);
        }

        res.status(500).json({
            success: false,
            error: error.message || "Erreur interne du serveur",
            details: error.response?.data || error.response?.body || null,
            meta: {
                duration_ms: duration,
                timestamp: new Date().toISOString(),
                endpoint: `${domain}.${method}`
            }
        });
    } finally {
        // Nettoyage si nécessaire
        if (client && typeof client.logout === 'function') {
            // optionnel: await client.logout();
        }
    }
});

// --- GESTION DES ERREURS 404 ---
app.use((req, res) => {
    res.status(404).json({
        error: 'Endpoint non trouvé',
        path: req.path,
        method: req.method,
        available_endpoints: ['GET /', 'GET /health', 'POST /api/twitter/call']
    });
});

// --- GESTION DES ERREURS GLOBALES ---
app.use((err, req, res, next) => {
    console.error('🔥 Erreur globale:', err.message);

    res.status(500).json({
        success: false,
        error: 'Erreur interne du serveur',
        message: NODE_ENV === 'development' ? err.message : undefined
    });
});

// --- DÉMARRAGE DU SERVEUR ---
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log('');
    console.log('╔════════════════════════════════════════════╗');
    console.log('║       🐦 Twitter Worker API Démarrée       ║');
    console.log('╠════════════════════════════════════════════╣');
    console.log(`║  🌍 URL: http://0.0.0.0:${PORT.toString().padStart(20)}║`);
    console.log(`║  🔐 Auth: Bearer ${API_SECRET.substring(0, 8)}...${' '.repeat(15)}║`);
    console.log(`║  🚀 Env: ${NODE_ENV.padEnd(28)}║`);
    console.log('╚════════════════════════════════════════════╝');
    console.log('');
});

// --- GESTION DES SIGNAUX POUR ARRÊT PROPRE ---
process.on('SIGTERM', () => {
    console.log('📶 Signal SIGTERM reçu, fermeture en cours...');
    server.close(() => {
        console.log('✅ Serveur fermé proprement');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('📶 Signal SIGINT reçu (Ctrl+C), fermeture en cours...');
    server.close(() => {
        console.log('✅ Serveur fermé proprement');
        process.exit(0);
    });
});

// Gestion des erreurs non capturées
process.on('uncaughtException', (err) => {
    console.error('💥 Exception non capturée:', err);
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('💥 Rejection non gérée:', reason);
    process.exit(1);
});

export default app;