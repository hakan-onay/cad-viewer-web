-- ============================================================
-- MATERIAL CATALOG COMPANY SCOPE
-- ============================================================

-- Entity tarafındaki yeni alan.
-- Eski tüm kayıtlar normal şirket malzemesi kabul edilir.
alter table material_catalog
    add column if not exists system_entry boolean not null default false;


-- ============================================================
-- ESKI GLOBAL UNIQUE KISITINI KALDIR
-- ============================================================

-- V1'de normalized_name UNIQUE oluşturulduğu için
-- farklı şirketler aynı malzeme adını kullanamıyordu.
alter table material_catalog
    drop constraint if exists material_catalog_normalized_name_key;


-- Constraint adı farklı oluşturulmuşsa onu da güvenli şekilde bul ve kaldır.
do $$
declare
    constraint_record record;
begin
    for constraint_record in
        select con.conname
        from pg_constraint con
        join pg_class rel
            on rel.oid = con.conrelid
        join pg_namespace nsp
            on nsp.oid = rel.relnamespace
        where nsp.nspname = 'public'
          and rel.relname = 'material_catalog'
          and con.contype = 'u'
          and pg_get_constraintdef(con.oid) = 'UNIQUE (normalized_name)'
    loop
        execute format(
            'alter table public.material_catalog drop constraint %I',
            constraint_record.conname
        );
    end loop;
end
$$;


-- ============================================================
-- UNIQUE KURALLARI
-- ============================================================

-- Aynı şirket aynı malzeme adını yalnızca bir kere ekleyebilir.
create unique index if not exists ux_material_catalog_company_name
    on material_catalog (
        created_by_company,
        normalized_name
    )
    where system_entry = false;


-- Sistem katalog kayıtlarının isimleri kendi içinde unique olsun.
create unique index if not exists ux_material_catalog_system_name
    on material_catalog (
        normalized_name
    )
    where system_entry = true;


-- ============================================================
-- ARAMA INDEXLERI
-- ============================================================

create index if not exists idx_material_catalog_company_search
    on material_catalog (
        created_by_company,
        active,
        normalized_name
    );


create index if not exists idx_material_catalog_system_search
    on material_catalog (
        active,
        normalized_name
    )
    where system_entry = true;
