# Mi Ropa

App web instalable (PWA) para saber dónde está cada prenda (CDMX, Edo Mex, mochila, prestada, perdida) y si está limpia, usada, sucia o lavando.

- Datos, fotos e inicio de sesión: Supabase (esquema en `supabase/01_esquema_v1.sql` del proyecto).
- `config.js` lleva el Project URL y la publishable key, que son públicos. La seguridad la dan las reglas RLS. Nunca pongas aquí la secret key.
- Se publica con GitHub Pages desde la rama `main`.

## Quitar el fondo de las fotos

Al tomar la foto, la app le quita el fondo dentro del mismo celular (no se manda a ningún servidor) y guarda la prenda recortada en WebP transparente.

- `vendor/fondo.mjs`: el proceso completo.
- `models/isnet-small.onnx`: modelo ISNet de [IMG.LY background-removal](https://github.com/imgly/background-removal-js) (licencia AGPL-3.0; este repositorio es público).
- `vendor/ort/`: ONNX Runtime Web 1.22 (MIT).
- `vendor/webp/`: codificador WebP de jSquash/Squoosh (Apache-2.0).

La primera vez se bajan unos 55 MB (modelo y motor) y quedan guardados en el celular.
