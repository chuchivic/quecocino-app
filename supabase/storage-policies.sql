-- ===========================================================================
-- Nevera - policies de Storage para el MVP (bucket publico)
-- Ejecuta este script en Supabase -> SQL Editor (o crea el bucket a mano,
-- pero la policy de INSERT para 'anon' es imprescindible para que el
-- navegador pueda subir fotos sin autenticacion).
-- ===========================================================================

-- 1) Bucket publico ------------------------------------------------------------
-- "public = true" permite leer cualquier objeto con getPublicUrl() sin firmar.
insert into storage.buckets (id, name, public)
values ('nevera-images', 'nevera-images', true)
on conflict (id) do update set public = true;

-- 2) Subida anonima ------------------------------------------------------------
-- Cualquiera puede INSERTAR en este bucket. Es lo esperado en un MVP anonimo.
-- (En produccion: bucket privado + URL firmada generada en el servidor,
--  y/o limite de tamano y rate limiting por IP.)
drop policy if exists "nevera_images_anon_insert" on storage.objects;
create policy "nevera_images_anon_insert"
  on storage.objects
  for insert
  to anon
  with check (bucket_id = 'nevera-images');

-- 3) Lectura -------------------------------------------------------------------
-- NO creamos policy de SELECT, y es DELIBERADO.
--
-- Con un bucket publico, la ruta /storage/v1/object/public/... NO pasa por RLS:
-- cualquiera que tenga la URL de un objeto lo ve. Pero eso NO permite LISTAR el
-- contenido del bucket.
--
-- Si anadiesemos "for select to anon using (bucket_id = 'nevera-images')",
-- cualquier visitante podria ejecutar storage.from('nevera-images').list() con la
-- anon key (que es publica: viaja en el bundle del navegador) y enumerar TODAS
-- las fotos subidas. En un bucket publico eso es justo lo que queremos evitar.
--
-- OJO: getPublicUrl() no consulta la API ni RLS (solo concatena la URL), asi que
-- no necesita ninguna policy de lectura.
--
-- Si algun dia el bucket pasa a privado, entonces SI hara falta lectura: la
-- opcion correcta es firmar las URLs en el servidor (createSignedUrl con la
-- service_role key) en lugar de abrir SELECT al rol anon.

-- NOTA: no creamos policies de UPDATE ni DELETE a proposito. El MVP nunca
-- sobrescribe ni borra fotos. Limpiaremos el bucket con una tarea programada
-- (pg_cron o un cron de Vercel) cuando empecemos a acumular imagenes.
