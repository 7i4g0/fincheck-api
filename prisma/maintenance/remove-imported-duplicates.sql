-- Remove as cópias que a importação de fatura criou para lançamentos que já
-- existiam no app. Em todos os casos a linha mantida é a do usuário (com
-- título e categoria próprios) e a apagada é a gerada pelo importador.
--
-- Como identificar as duas: o importador grava installments = 1,
-- installment_group_id = NULL e a parcela apenas no texto do nome
-- ("- Parcela 4/12"), enquanto o lançamento do usuário tem as colunas de
-- parcela preenchidas e installment_group_id.
--
-- SQL puro, sem variáveis de psql: cada comando é independente e pode ser
-- executado sozinho em qualquer cliente (DBeaver, pgAdmin, console web).
--
-- COMO USAR
-- 0. Conecte no banco `fincheck`, schema `public`. O servidor também tem um
--    `neondb` vazio, que é o padrão do Neon e o que os clientes abrem sozinhos
--    — conectado nele o script falha com "relation does not exist".
-- 1. Troque a data em `params` pelo instante em que a importação rodou.
--    Ela aparece uma vez por comando — confira todas antes de executar.
-- 2. Rode o SELECT, confira as linhas retornadas.
-- 3. Só então rode o DELETE correspondente.
-- 4. Se o seu cliente permitir transação, envolva os DELETE em
--    BEGIN / COMMIT para poder desfazer com ROLLBACK.


-- ============================================================
-- 1) PARCELAS — conferência
-- O emissor lança toda parcela no dia de abertura da fatura e o usuário na
-- data da compra, então a distância de dias não serve de filtro: o que amarra
-- o par é mesmo cartão, mesmo valor, mesmo total de parcelas e mesmo ciclo de
-- fatura (janela de 31 dias a partir da abertura).
-- ============================================================
WITH params AS (
  SELECT TIMESTAMPTZ '2000-01-01 00:00:00+00' AS import_start
)
SELECT imported.id, imported.date::date, imported.value, imported.name
FROM credit_card_transactions imported
WHERE imported.created_at >= (SELECT import_start FROM params)
  AND imported.installments = 1
  AND imported.installment_group_id IS NULL
  AND imported.name ~ '- Parcela [0-9]+/[0-9]+$'
  AND EXISTS (
    SELECT 1
    FROM credit_card_transactions original
    WHERE original.credit_card_id = imported.credit_card_id
      AND original.id <> imported.id
      AND original.installment_group_id IS NOT NULL
      AND round(original.value::numeric, 2) = round(imported.value::numeric, 2)
      AND original.installments =
          (regexp_match(imported.name, '- Parcela [0-9]+/([0-9]+)$'))[1]::int
      AND original.created_at < (SELECT import_start FROM params)
      AND original.date >= imported.date
      AND original.date < imported.date + interval '31 days'
  )
ORDER BY imported.date, imported.value;


-- ============================================================
-- 1) PARCELAS — exclusão
-- ============================================================
WITH params AS (
  SELECT TIMESTAMPTZ '2000-01-01 00:00:00+00' AS import_start
)
DELETE FROM credit_card_transactions imported
WHERE imported.created_at >= (SELECT import_start FROM params)
  AND imported.installments = 1
  AND imported.installment_group_id IS NULL
  AND imported.name ~ '- Parcela [0-9]+/[0-9]+$'
  AND EXISTS (
    SELECT 1
    FROM credit_card_transactions original
    WHERE original.credit_card_id = imported.credit_card_id
      AND original.id <> imported.id
      AND original.installment_group_id IS NOT NULL
      AND round(original.value::numeric, 2) = round(imported.value::numeric, 2)
      AND original.installments =
          (regexp_match(imported.name, '- Parcela [0-9]+/([0-9]+)$'))[1]::int
      AND original.created_at < (SELECT import_start FROM params)
      AND original.date >= imported.date
      AND original.date < imported.date + interval '31 days'
  );


-- ============================================================
-- 2) COMPRAS À VISTA, MESMO COMERCIANTE — conferência
-- Cobranças recorrentes tipo seguro, em que o usuário usa sempre o mesmo dia
-- e o emissor cobra em outro. A janela de 10 dias evita apagar compras
-- repetidas de verdade no mesmo comerciante.
-- ============================================================
WITH params AS (
  SELECT TIMESTAMPTZ '2000-01-01 00:00:00+00' AS import_start
)
SELECT imported.id, imported.date::date, imported.value, imported.name
FROM credit_card_transactions imported
WHERE imported.created_at >= (SELECT import_start FROM params)
  AND imported.installment_group_id IS NULL
  AND imported.name !~ '- Parcela [0-9]+/[0-9]+$'
  AND EXISTS (
    SELECT 1
    FROM credit_card_transactions original
    WHERE original.credit_card_id = imported.credit_card_id
      AND original.id <> imported.id
      AND round(original.value::numeric, 2) = round(imported.value::numeric, 2)
      AND original.created_at < (SELECT import_start FROM params)
      AND original.date BETWEEN imported.date - interval '10 days'
                            AND imported.date + interval '10 days'
      AND btrim(lower(translate(original.name,
            'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
            'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))) =
          btrim(lower(translate(imported.name,
            'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
            'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')))
  )
ORDER BY imported.date, imported.value;


-- ============================================================
-- 2) COMPRAS À VISTA, MESMO COMERCIANTE — exclusão
-- ============================================================
WITH params AS (
  SELECT TIMESTAMPTZ '2000-01-01 00:00:00+00' AS import_start
)
DELETE FROM credit_card_transactions imported
WHERE imported.created_at >= (SELECT import_start FROM params)
  AND imported.installment_group_id IS NULL
  AND imported.name !~ '- Parcela [0-9]+/[0-9]+$'
  AND EXISTS (
    SELECT 1
    FROM credit_card_transactions original
    WHERE original.credit_card_id = imported.credit_card_id
      AND original.id <> imported.id
      AND round(original.value::numeric, 2) = round(imported.value::numeric, 2)
      AND original.created_at < (SELECT import_start FROM params)
      AND original.date BETWEEN imported.date - interval '10 days'
                            AND imported.date + interval '10 days'
      AND btrim(lower(translate(original.name,
            'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
            'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))) =
          btrim(lower(translate(imported.name,
            'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
            'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')))
  );


-- ============================================================
-- 3) RENOMEADOS POR COMPLETO — revisão manual
-- Pares em que o usuário trocou o título inteiro não têm como ser pegos por
-- regra automática. Este SELECT lista os candidatos: mesmo cartão, mesmo
-- valor, até 3 dias de distância, uma linha importada e uma anterior.
-- Apague pelo id, um a um, depois de conferir.
-- ============================================================
WITH params AS (
  SELECT TIMESTAMPTZ '2000-01-01 00:00:00+00' AS import_start
)
SELECT imported.id AS importada,
       imported.date::date AS data_importada,
       imported.name AS nome_importado,
       original.id AS existente,
       original.date::date AS data_existente,
       original.name AS nome_existente,
       imported.value
FROM credit_card_transactions imported
JOIN credit_card_transactions original
  ON original.credit_card_id = imported.credit_card_id
 AND original.id <> imported.id
 AND round(original.value::numeric, 2) = round(imported.value::numeric, 2)
 AND original.created_at < (SELECT import_start FROM params)
 AND original.date BETWEEN imported.date - interval '3 days'
                       AND imported.date + interval '3 days'
WHERE imported.created_at >= (SELECT import_start FROM params)
ORDER BY imported.value DESC;
