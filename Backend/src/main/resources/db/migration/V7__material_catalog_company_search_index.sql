-- ============================================================
-- MATERIAL CATALOG COMPANY SEARCH INDEX
-- ============================================================

-- Önce eski genel şirket arama indeksini kaldır.
drop index if exists idx_material_catalog_company_search;

-- Sadece şirket malzemelerini kapsayan daha doğru indeks.
create index idx_material_catalog_company_search
    on material_catalog (
        created_by_company,
        active,
        normalized_name
    )
    where system_entry = false;
