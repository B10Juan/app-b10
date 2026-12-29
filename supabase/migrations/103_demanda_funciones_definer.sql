-- 103 · Análisis de la demanda: Inicio sin pasar por las reglas de seguridad fila a fila (29/12/2026)
-- «No se ha podido calcular: statement timeout» en Inicio. demanda_inicio (y nuevos/recuperados, el detalle y el desglose)
-- leían los pedidos como el usuario conectado, así que Postgres aplicaba a cada línea las reglas de seguridad de la
-- tabla de pedidos y de las vistas de clientes, agentes y grupos (y desde la 102, también las de «mis clientes»).
-- Ahora, como el resto de funciones rápidas de la demanda (73, 75, 85), comprueban el permiso «demanda» una vez y leen
-- sin esas reglas. El límite de «solo mis clientes» de los agentes se sigue aplicando: va en comercial._where (102).
-- No cambia ningún resultado. Se puede ejecutar más de una vez.
begin;
do $$
declare f record; d text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
           where n.nspname = 'comercial' and l.lanname = 'plpgsql'
             and p.proname in ('demanda_inicio','demanda_clientes_nr','demanda_serie','demanda_desglose')
  loop
    d := pg_get_functiondef(f.oid);
    if d !~* 'security definer' then
      d := regexp_replace(d, '\n LANGUAGE plpgsql', E'\n LANGUAGE plpgsql\n SECURITY DEFINER', 'i');
    end if;
    if d !~* 'set search_path' then
      d := regexp_replace(d, '\n SECURITY DEFINER', E'\n SECURITY DEFINER\n SET search_path TO ''comercial'', ''ax'', ''public''', 'i');
    end if;
    if d !~* 'core\.puede\(''demanda''\)' then
      d := regexp_replace(d, '(\$function\$[\s\S]*?\mbegin\M)', E'\\1\n  if not core.puede(''demanda'') then raise exception ''Sin permiso''; end if;', 'i');
    end if;
    execute d;
  end loop;
end $$;
commit;
