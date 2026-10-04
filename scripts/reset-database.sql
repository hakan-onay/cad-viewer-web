-- CAD Viewer - TAM VERİTABANI SIFIRLAMA
--
-- DİKKAT: Bu script public şemasındaki HER ŞEYİ siler. Tüm şirketler,
-- kullanıcılar, projeler, DWG/DXF dosya içerikleri, teklifler ve
-- flyway_schema_history kaydı gider. Geri dönüşü yoktur.
--
-- Kullanım:
--   docker compose exec -T postgres psql -U cadviewer -d cadviewer < scripts/reset-database.sql
--
-- Sonrasında backend'i yeniden başlatın. Flyway boş şemayı görüp
-- V1__baseline.sql'i sıfırdan uygular, SuperuserBootstrap ise .env'deki
-- SUPERUSER_USERNAME / SUPERUSER_PASSWORD ile tek yönetici hesabını yeniden kurar.

begin;

-- Şemayı komple düşürüp yeniden kurmak, tabloları tek tek silmekten daha
-- güvenilir: yabancı anahtar sırası, artık kalmış indeksler, eski migration
-- denemelerinden kalan tablolar ve flyway_schema_history hepsi birlikte gider.
drop schema public cascade;
create schema public;

-- Varsayılan yetkiler şema yeniden oluşturulunca sıfırlandığı için geri verilir.
grant usage on schema public to public;
grant create on schema public to current_user;

-- Supabase gibi kurulumlarda gelen anon/authenticated rolleri şemaya
-- erişememelidir; uygulama yalnızca kendi servis kullanıcısıyla bağlanır.
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        execute 'revoke all privileges on schema public from anon';
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        execute 'revoke all privileges on schema public from authenticated';
    end if;
end $$;

commit;

-- Doğrulama: aşağıdaki sorgu 0 satır döndürmelidir.
select table_name from information_schema.tables where table_schema = 'public';
