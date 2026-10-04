-- V5 ve V6 aynı indeks adlarını farklı kolonlarla tanımladığı için V6'daki
-- IF NOT EXISTS ifadeleri eski, yanlış indeksleri koruyabiliyordu. Entity'nin
-- kullanmadığı company_id kolonunu ve eski indeksleri kaldırıp tenant kapsamını
-- tek kaynak olan created_by_company + system_entry üzerinden kurar.

drop index if exists ux_material_catalog_company_name;
drop index if exists ux_material_catalog_system_name;
drop index if exists idx_material_catalog_company_search;
drop index if exists idx_material_catalog_system_search;

alter table material_catalog
    drop column if exists company_id;

-- Eski yanlış indeks nedeniyle company_id NULL kalan satırlarda aynı tenant ve
-- isim için mükerrer kayıt oluşmuş olabilir. En uygun kaydı tut, kullanım
-- sayılarını birleştir ve doğru unique indeksleri ancak bundan sonra kur.
with ranked as (
    select
        id,
        row_number() over (
            partition by
                system_entry,
                case when system_entry then null else created_by_company end,
                normalized_name
            order by active desc, usage_count desc, updated_at desc, id
        ) as duplicate_order,
        sum(usage_count) over (
            partition by
                system_entry,
                case when system_entry then null else created_by_company end,
                normalized_name
        ) as total_usage_count,
        bool_or(active) over (
            partition by
                system_entry,
                case when system_entry then null else created_by_company end,
                normalized_name
        ) as any_active
    from material_catalog
), merged as (
    update material_catalog keeper
       set usage_count = ranked.total_usage_count,
           active = ranked.any_active,
           updated_at = current_timestamp
      from ranked
     where keeper.id = ranked.id
       and ranked.duplicate_order = 1
    returning keeper.id
)
delete from material_catalog duplicate
using ranked
where duplicate.id = ranked.id
  and ranked.duplicate_order > 1;

create unique index ux_material_catalog_company_name
    on material_catalog(created_by_company, normalized_name)
    where system_entry = false;

create unique index ux_material_catalog_system_name
    on material_catalog(normalized_name)
    where system_entry = true;

create index idx_material_catalog_company_search
    on material_catalog(created_by_company, normalized_name, usage_count desc)
    where system_entry = false and active = true;

create index idx_material_catalog_system_search
    on material_catalog(normalized_name, usage_count desc)
    where system_entry = true and active = true;

-- `%aranan%` autocomplete sorgularını tam tablo taramasından çıkarır.
create extension if not exists pg_trgm;

create index idx_material_catalog_active_normalized_trgm
    on material_catalog using gin (normalized_name gin_trgm_ops)
    where active = true;

-- Günlük saklama işi yalnız temizlenecek küçük kümeleri tarar.
create index idx_refresh_revoked_at
    on refresh_tokens(revoked_at)
    where revoked_at is not null;

create index idx_project_shares_revoked_at
    on project_shares(revoked_at)
    where revoked_at is not null;

create index idx_projects_deleted_updated_at
    on cad_projects(updated_at)
    where deleted = true;

create index idx_sponsors_inactive_updated_at
    on company_sponsors(updated_at)
    where active = false;

create index idx_material_catalog_inactive_updated_at
    on material_catalog(updated_at)
    where active = false;

create index idx_audit_logs_created_at
    on audit_logs(created_at);

-- Yönetici kullanıcı listeleri ağır entity/şirket logosu taşımadan projection
-- döndürür. V1/V9'daki indeks kolon sırası ORDER BY created_at kullanımını
-- engelliyordu; aynı iki indeksi daha küçük partial biçimde yeniden kurarız.
drop index if exists idx_users_role_lifecycle;
create index idx_users_role_lifecycle
    on user_accounts(role, created_at desc)
    include (enabled)
    where deleted = false;

drop index if exists idx_users_company_lifecycle;
create index idx_users_company_lifecycle
    on user_accounts(company_id, role, created_at desc)
    include (enabled)
    where deleted = false;

-- CAD panelindeki bir proje tek mantıksal teklife bağlıdır. Eski UI yarışları
-- mükerrer kayıt bıraktıysa en son güncelleneni koru; child tablolar FK cascade
-- ile temizlenir. Runtime POST da aynı kaydı günceller.
with ranked_offers as (
    select
        id,
        row_number() over (
            partition by company_id, source_project_id
            order by updated_at desc, created_at desc, id
        ) as duplicate_order
    from offers
    where source_project_id is not null
)
delete from offers duplicate
using ranked_offers ranked
where duplicate.id = ranked.id
  and ranked.duplicate_order > 1;

create unique index ux_offers_company_source_project
    on offers(company_id, source_project_id)
    where source_project_id is not null;

-- Silinen hesabın kullanıcı adı anonimleştirme alanı ile aktif hesaplar
-- çakışamaz. Uygulama da yeni adlarda bu öneki reddeder.
alter table user_accounts
    add constraint ck_active_username_not_deleted_prefix
    check (deleted = true or username_normalized not like 'deleted-%');
