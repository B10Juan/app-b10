-- Paga extra de verano cobrada en la nómina ordinaria (finiquito).
-- Ya se imputa mes a mes con la prorrata de la paga de verano, así que la APP no la suma como coste del mes.
alter table rrhh.nomina_mensual add column if not exists extra_finiquito numeric not null default 0;
comment on column rrhh.nomina_mensual.extra_finiquito is 'Paga extra de verano pagada en la nómina ordinaria (finiquito): ya se ha imputado con la prorrata mensual, no es coste del mes';
