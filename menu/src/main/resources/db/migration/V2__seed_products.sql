INSERT INTO products (
    id,
    name,
    description,
    category,
    price,
    is_available,
    is_retired,
    created_at,
    updated_at,
    retired_at,
    version
) VALUES
    (
        '94e4c10e-1332-48f9-b50f-d8eeae97d2e0',
        'Almuerzo ejecutivo',
        'Plato principal acompañado de sopa, arroz, ensalada y bebida.',
        'LUNCH',
        12000,
        TRUE,
        FALSE,
        '2026-11-18T14:00:00Z',
        '2026-11-18T14:00:00Z',
        NULL,
        0
    ),
    (
        '54363db5-b4cc-4191-b85f-08ed768d5a2b',
        'Jugo natural',
        'Jugo fresco preparado con fruta de temporada.',
        'DRINK',
        4000,
        TRUE,
        FALSE,
        '2026-11-18T14:05:00Z',
        '2026-11-18T14:05:00Z',
        NULL,
        0
    );
