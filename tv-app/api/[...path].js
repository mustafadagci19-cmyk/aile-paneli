// Vercel serverless giriş noktası: /api/* isteklerini Express uygulamasına yönlendirir.
// Yerel geliştirmede server.js doğrudan listen eder; burada sadece app export edilir.
import app from '../server.js';

export default app;
