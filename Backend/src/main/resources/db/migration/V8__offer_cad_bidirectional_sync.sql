-- CAD <-> Teklif çift yönlü senkronizasyon desteği
--
-- Offer.update() sırasında Hibernate mevcut offer_items satırlarını orphanRemoval
-- ile silip aynı client_id değerleriyle yeni satırlar ekleyebilir. PostgreSQL'deki
-- anlık UNIQUE kontrolü INSERT aşamasında eski satırlar henüz silinmediyse yanlış
-- duplicate-key hatasına yol açabilir. Constraint'i transaction sonuna erteleyerek
-- gerçek nihai durumu kontrol ettiriyoruz.

DO $$
DECLARE
    existing_constraint text;
    existing_deferrable boolean;
BEGIN
    SELECT c.conname, c.condeferrable
      INTO existing_constraint, existing_deferrable
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'offer_items'
       AND c.contype = 'u'
       AND pg_get_constraintdef(c.oid) LIKE 'UNIQUE (offer_id, client_id)%'
     LIMIT 1;

    IF existing_constraint IS NOT NULL
       AND (existing_constraint <> 'uq_offer_items_offer_client'
            OR NOT existing_deferrable) THEN
        EXECUTE format(
            'ALTER TABLE public.offer_items DROP CONSTRAINT %I',
            existing_constraint
        );
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = 'public'
           AND t.relname = 'offer_items'
           AND c.conname = 'uq_offer_items_offer_client'
           AND c.condeferrable
    ) THEN
        ALTER TABLE public.offer_items
            ADD CONSTRAINT uq_offer_items_offer_client
            UNIQUE (offer_id, client_id)
            DEFERRABLE INITIALLY DEFERRED;
    END IF;
END $$;
