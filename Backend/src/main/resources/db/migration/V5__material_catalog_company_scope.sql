-- ============================================================
-- Material catalog company scope
--
-- company_id IS NULL  -> sistem genelinde ortak malzeme
-- company_id IS NOT NULL -> yalnızca ilgili şirkete ait malzeme
-- ============================================================

-- 1) Sahip şirket alanını ekle.
alter table material_catalog
    add column if not exists company_id uuid references companies(id);

-- 2) Mevcut kayıtların tamamı daha önce kullanıcı/şirket tarafından
-- oluşturulduğu için onları kendi şirketlerinin kataloğuna taşı.
update material_catalog
set company_id = created_by_company
where company_id is null;

-- 3) Eski global unique kısıtını kaldır.
-- Eski şemada "normalized_name varchar(300) not null unique" olarak
-- oluşturulduğu için PostgreSQL varsayılan adı aşağıdaki gibidir.
alter table material_catalog
    drop constraint if exists material_catalog_normalized_name_key;

-- Eski arama indeksini yeni tenant kapsamlı indekslerle değiştir.
drop index if exists idx_material_catalog_search;

-- 4) Aynı şirket içerisinde aynı normalize isim yalnızca bir kez bulunabilir.
create unique index if not exists ux_material_catalog_company_name
    on material_catalog(company_id, normalized_name)
    where company_id is not null;

-- 5) Sistem kataloğunda aynı normalize isim yalnızca bir kez bulunabilir.
create unique index if not exists ux_material_catalog_system_name
    on material_catalog(normalized_name)
    where company_id is null;

-- 6) Şirket kataloğu autocomplete araması.
create index if not exists idx_material_catalog_company_search
    on material_catalog(company_id, active, normalized_name, usage_count desc)
    where company_id is not null;

-- 7) Sistem kataloğu autocomplete araması.
create index if not exists idx_material_catalog_system_search
    on material_catalog(active, normalized_name, usage_count desc)
    where company_id is null;
