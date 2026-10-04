-- CAD Viewer performance indexes
-- Güvenle tekrar çalıştırılabilir.
-- Flyway migration değildir; mevcut V1/V5/V6/V7 dosyalarına dokunmaz.

create extension if not exists pg_trgm;

create index if not exists idx_material_catalog_active_normalized_trgm
    on material_catalog
    using gin (normalized_name gin_trgm_ops)
    where active = true;

create index if not exists idx_material_catalog_system_active_name
    on material_catalog (name)
    where system_entry = true and active = true;

create index if not exists idx_offers_company_updated_at
    on offers (company_id, updated_at desc);

analyze material_catalog;
analyze offers;
