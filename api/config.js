// Public runtime config for the browser app. Only the Supabase URL and the
// publishable (anon) key are exposed; both are designed for browser use and
// row-level security governs access. No secret keys here.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
  });
}
