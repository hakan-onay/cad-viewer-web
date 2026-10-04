-- Kullanıcı hesaplarında e-posta ile girişi kaldırıp global benzersiz
-- kullanıcı adına geçer. Şirketin kurumsal iletişim e-postası bu alanın
-- parçası değildir ve companies.email içinde kalır.

alter table user_accounts
    add column username_normalized varchar(64);

-- Aktif/pasif, parola, rol, şirket veya kullanıcı adı değişiminden önce
-- üretilmiş access tokenların yeniden etkinleşmesini önleyen sayaçlar.
alter table user_accounts
    add column auth_version bigint not null default 0;

alter table companies
    add column auth_version bigint not null default 0;

with normalized as (
    select
        id,
        deleted,
        case
            when deleted then 'deleted-' || id::text
            else regexp_replace(
                regexp_replace(
                    lower(regexp_replace(split_part(email_normalized, '@', 1), '[^a-z0-9._-]', '', 'g')),
                    '^[^a-z0-9]+', '', 'g'
                ),
                '[^a-z0-9]+$', '', 'g'
            )
        end as candidate
    from user_accounts
), safe_names as (
    select
        id,
        deleted,
        case
            when deleted then candidate
            -- Migration tarafından üretilen ad öneklerini kullanıcı kaynaklı
            -- adaylardan ayır; böylece çakışma matematiksel olarak engellenir.
            when length(candidate) between 3 and 64
                 and candidate not like 'migrated-%'
                 and candidate not like 'deleted-%'
                then candidate
            else 'migrated-' || id::text
        end as base_name
    from normalized
), ranked as (
    select
        id,
        base_name,
        row_number() over (partition by base_name order by id) as duplicate_number,
        count(*) over (partition by base_name) as duplicate_count
    from safe_names
)
update user_accounts account
set username_normalized = case
    when ranked.duplicate_count = 1 or ranked.duplicate_number = 1
        then ranked.base_name
    else 'migrated-' || ranked.id::text
end
from ranked
where account.id = ranked.id;

alter table user_accounts
    alter column username_normalized set not null;

alter table user_accounts
    add constraint ck_user_accounts_username_format
    check (username_normalized ~ '^[a-z0-9]([a-z0-9._-]{1,62}[a-z0-9])$');

create unique index ux_user_accounts_username
    on user_accounts(username_normalized);

-- Yeni modelde her şirkette tek yönetici bulunur. Daha önce bir şirkete
-- birden fazla yönetici atanmışsa aktif ve en eski hesap yönetici kalır;
-- diğer hesaplar veri kaybetmeden normal şirkete kullanıcısına dönüştürülür.
with ranked_admins as (
    select
        id,
        row_number() over (
            partition by company_id
            order by enabled desc, created_at asc, id
        ) as manager_order
    from user_accounts
    where role = 'COMPANY_ADMIN'
      and deleted = false
)
update user_accounts account
set role = 'USER', updated_at = current_timestamp
from ranked_admins ranked
where account.id = ranked.id
  and ranked.manager_order > 1;

create unique index ux_single_company_admin
    on user_accounts(company_id)
    where role = 'COMPANY_ADMIN' and deleted = false;

alter table user_accounts
    drop constraint if exists user_accounts_email_normalized_key;
alter table user_accounts drop column email_normalized;

create index idx_users_role_lifecycle
    on user_accounts(role, deleted, enabled, created_at desc);

create index idx_refresh_active_user
    on refresh_tokens(user_id, expires_at)
    where revoked_at is null;
