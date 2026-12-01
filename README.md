# Mi Ropa

App web instalable (PWA) para saber dónde está cada prenda (CDMX, Edo Mex, mochila, prestada, perdida) y si está limpia, usada, sucia o lavando.

- Datos, fotos e inicio de sesión: Supabase (esquema en `supabase/01_esquema_v1.sql` del proyecto).
- `config.js` lleva el Project URL y la publishable key, que son públicos. La seguridad la dan las reglas RLS. Nunca pongas aquí la secret key.
- Se publica con GitHub Pages desde la rama `main`.
