-- 002 · Knowledge spaces + controlled tagging vocabulary (T-12)
-- Additive and idempotent: safe to run more than once; never drops or rewrites existing data.
-- Source of truth for codes: schemas/taxonomy.py (tests/test_schemas.py checks this seed matches it).
--
--   Space  = exactly one per document / unit; hard retrieval + access boundary.
--            COMPANY and LIBRARY are shared by every project; each client project is its own space.
--   Facets = many-to-many tags (industry / process / topic) for filtering only.

SET search_path = kb, public;

-- 1. Spaces -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS spaces (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code        text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,39}$'),
    kind        text NOT NULL CHECK (kind IN ('company','library','client')),
    name        text NOT NULL,
    client_ref  text,                                   -- client spaces only
    status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz,
    CHECK (kind = 'client' OR client_ref IS NULL)
);
-- Only one company space and one library space may exist.
CREATE UNIQUE INDEX IF NOT EXISTS spaces_one_company ON spaces (kind) WHERE kind IN ('company','library');

INSERT INTO spaces (code, kind, name) VALUES
    ('COMPANY', 'company', 'INNOPRO company'),
    ('LIBRARY', 'library', 'Method library')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS space_members (
    space_id      uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    principal_oid text NOT NULL,                        -- Entra object id (user or group)
    role          text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member','viewer')),
    added_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (space_id, principal_oid)
);

-- 2. Controlled vocabulary ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS taxonomy (
    facet     text NOT NULL CHECK (facet IN ('industry','process','topic')),
    code      text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
    label_en  text NOT NULL,
    label_zh  text NOT NULL,
    active    boolean NOT NULL DEFAULT true,
    PRIMARY KEY (facet, code)
);

INSERT INTO taxonomy (facet, code, label_en, label_zh) VALUES
    ('industry', 'construction',           'Construction & trades',        '建筑与工程'),
    ('industry', 'property_management',    'Property & body corporate',    '物业与业主委员会'),
    ('industry', 'professional_services',  'Professional services',        '专业服务'),
    ('industry', 'finance_lending',        'Finance & lending',            '金融与贷款'),
    ('industry', 'health_aged_care',       'Health & aged care',           '医疗与养老'),
    ('industry', 'retail_ecommerce',       'Retail & e-commerce',          '零售与电商'),
    ('industry', 'wholesale_distribution', 'Wholesale & distribution',     '批发与分销'),
    ('industry', 'manufacturing',          'Manufacturing',                '制造业'),
    ('industry', 'hospitality_tourism',    'Hospitality & tourism',        '餐饮与旅游'),
    ('industry', 'primary_industries',     'Primary industries',           '农业与初级产业'),
    ('industry', 'education',              'Education',                    '教育'),
    ('industry', 'nonprofit_community',    'Non-profit & community',       '非营利与社区'),
    ('process',  'lead_to_sale',           'Lead to sale',                 '获客与销售'),
    ('process',  'quote_to_order',         'Quote to order',               '报价到下单'),
    ('process',  'order_fulfilment',       'Order fulfilment',             '订单履约'),
    ('process',  'procure_to_pay',         'Procure to pay',               '采购到付款'),
    ('process',  'invoice_to_cash',        'Invoice to cash',              '开票到收款'),
    ('process',  'expense_reimbursement',  'Expenses & reimbursement',     '费用与报销'),
    ('process',  'payroll_hr',             'Payroll & HR',                 '薪资与人事'),
    ('process',  'compliance_reporting',   'Compliance & reporting',       '合规与申报'),
    ('process',  'customer_service',       'Customer service',             '客户服务'),
    ('process',  'project_delivery',       'Project delivery',             '项目交付'),
    ('process',  'document_processing',    'Document processing',          '单据与文档处理'),
    ('process',  'management_reporting',   'Management reporting',         '经营报表'),
    ('topic',    'ai_automation',          'AI & automation',              'AI 与自动化'),
    ('topic',    'systems_integration',    'Systems integration',          '系统集成'),
    ('topic',    'data_quality',           'Data quality',                 '数据质量'),
    ('topic',    'security_privacy',       'Security & privacy',           '安全与隐私'),
    ('topic',    'pricing_commercial',     'Pricing & commercial',         '定价与商务'),
    ('topic',    'change_adoption',        'Change & adoption',            '变革与推广'),
    ('topic',    'tax_gst',                'Tax & GST',                    '税务与 GST'),
    ('topic',    'governance',             'Governance & approvals',       '治理与审批')
ON CONFLICT (facet, code) DO UPDATE SET label_en = EXCLUDED.label_en, label_zh = EXCLUDED.label_zh;

CREATE TABLE IF NOT EXISTS document_facets (
    document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    facet       text NOT NULL,
    code        text NOT NULL,
    suggested_by text NOT NULL DEFAULT 'manual',        -- 'manual' or model@prompt that proposed it
    confirmed   boolean NOT NULL DEFAULT false,          -- AI suggestions need a person to confirm
    PRIMARY KEY (document_id, facet, code),
    FOREIGN KEY (facet, code) REFERENCES taxonomy(facet, code)
);

CREATE TABLE IF NOT EXISTS unit_facets (
    unit_id uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
    facet   text NOT NULL,
    code    text NOT NULL,
    PRIMARY KEY (unit_id, facet, code),
    FOREIGN KEY (facet, code) REFERENCES taxonomy(facet, code)
);
CREATE INDEX IF NOT EXISTS unit_facets_lookup ON unit_facets (facet, code);

-- 3. Every document and unit belongs to exactly one space ---------------------------------------
ALTER TABLE documents       ADD COLUMN IF NOT EXISTS space_id uuid REFERENCES spaces(id);
ALTER TABLE knowledge_units ADD COLUMN IF NOT EXISTS space_id uuid REFERENCES spaces(id);
ALTER TABLE knowledge_units ADD COLUMN IF NOT EXISTS promoted_from uuid REFERENCES knowledge_units(id);

-- Backfill anything created before spaces existed into COMPANY, then make the column mandatory.
UPDATE documents       SET space_id = (SELECT id FROM spaces WHERE code = 'COMPANY') WHERE space_id IS NULL;
UPDATE knowledge_units SET space_id = (SELECT id FROM spaces WHERE code = 'COMPANY') WHERE space_id IS NULL;
ALTER TABLE documents       ALTER COLUMN space_id SET NOT NULL;
ALTER TABLE knowledge_units ALTER COLUMN space_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS documents_space_idx ON documents (space_id);
CREATE INDEX IF NOT EXISTS ku_space_status_idx ON knowledge_units (space_id, status);

-- 4. Retrieval scope ----------------------------------------------------------------------------
-- Current space + COMPANY (+ LIBRARY when asked). Never another client's space. Never archived spaces.
CREATE OR REPLACE FUNCTION searchable_spaces(p_space uuid, p_include_library boolean DEFAULT true)
RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
    SELECT s.id
    FROM kb.spaces s
    WHERE s.status = 'active'
      AND (s.id = p_space
           OR s.kind = 'company'
           OR (p_include_library AND s.kind = 'library'));
$$;

-- 5. Library units must be de-identified ---------------------------------------------------------
CREATE OR REPLACE FUNCTION library_units_deidentified() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT kind FROM kb.spaces WHERE id = NEW.space_id) = 'library'
       AND (NEW.client_ref IS NOT NULL OR NEW.visibility = 'confidential') THEN
        RAISE EXCEPTION 'LIBRARY units must be de-identified (no client_ref, not confidential)';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ku_library_deidentified ON knowledge_units;
CREATE TRIGGER ku_library_deidentified
    BEFORE INSERT OR UPDATE OF space_id, client_ref, visibility ON knowledge_units
    FOR EACH ROW EXECUTE FUNCTION library_units_deidentified();
