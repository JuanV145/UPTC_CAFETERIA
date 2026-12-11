#!/bin/bash
# One-shot, idempotent setup of the log platform (runs in the es-setup container):
#   1. passwords for kibana_system and a least-privilege writer for Filebeat
#   2. ILM policy (rollover daily, delete after LOG_RETENTION_DAYS)
#   3. ingest pipeline "cafeteria-logs" that normalises Caddy, auth-service and Keycloak lines
#   4. index template for the data stream logs-cafeteria-*
#   5. Kibana data view and saved searches (the "log console")
set -euo pipefail

ES=http://elasticsearch:9200
KB=http://kibana:5601/logs
AUTH=(-u "elastic:${ELASTIC_PASSWORD}")
JSON=(-H "Content-Type: application/json")
RETENTION="${LOG_RETENTION_DAYS:-7}d"

es() { # method path body
  local code
  code=$(curl -s -o /tmp/es.out -w '%{http_code}' "${AUTH[@]}" "${JSON[@]}" -X "$1" "$ES$2" -d "$3")
  if [ "$code" -ge 300 ]; then echo "ES $1 $2 -> $code: $(cat /tmp/es.out)"; exit 1; fi
  echo "ES $1 $2 -> $code"
}

kb() { # method path body
  local code
  code=$(curl -s -o /tmp/kb.out -w '%{http_code}' "${AUTH[@]}" "${JSON[@]}" -H "kbn-xsrf: setup" -X "$1" "$KB$2" -d "$3")
  if [ "$code" -ge 300 ]; then echo "KB $1 $2 -> $code: $(cat /tmp/kb.out)"; exit 1; fi
  echo "KB $1 $2 -> $code"
}

echo "Waiting for Elasticsearch..."
until curl -s "${AUTH[@]}" "$ES/_cluster/health" | grep -qE '"status":"(green|yellow)"'; do sleep 5; done

# ---- 1. users ----
es POST /_security/user/kibana_system/_password "{\"password\":\"${KIBANA_SYSTEM_PASSWORD}\"}"
es PUT /_security/role/cafeteria_logs_writer '{
  "cluster": ["monitor", "read_pipeline", "read_ilm"],
  "indices": [{ "names": ["logs-cafeteria-*"], "privileges": ["create_doc", "auto_configure", "view_index_metadata"] }]
}'
es PUT /_security/user/filebeat_writer "{\"password\":\"${FILEBEAT_WRITER_PASSWORD}\",\"roles\":[\"cafeteria_logs_writer\"],\"full_name\":\"Filebeat log shipper\"}"

# ---- 2. retention ----
es PUT /_ilm/policy/cafeteria-logs "{
  \"policy\": { \"phases\": {
    \"hot\":    { \"actions\": { \"rollover\": { \"max_age\": \"1d\", \"max_primary_shard_size\": \"1gb\" } } },
    \"delete\": { \"min_age\": \"${RETENTION}\", \"actions\": { \"delete\": {} } }
  } }
}"

# ---- 3. ingest pipeline: one shape for every service ----
es PUT /_ingest/pipeline/cafeteria-logs '{
  "description": "Normalises Caddy, auth-service (slog) and Keycloak (JSON) logs of the cafeteria platform",
  "processors": [
    { "set": { "field": "service.name", "copy_from": "container.labels.com_docker_compose_service", "ignore_empty_value": true } },
    { "script": {
        "lang": "painless",
        "ignore_failure": true,
        "source": "def a = ctx.app; if (a == null || !(a instanceof Map)) { ctx.log_level = \"INFO\"; ctx.message_text = ctx.message; return; } if (a.level != null) { ctx.log_level = a.level.toString().toUpperCase(); } if (a.msg != null) { ctx.message_text = a.msg; } if (a.correlationId != null) { ctx.correlation_id = a.correlationId; } if (a.method != null) { ctx.http_method = a.method; } if (a.path != null) { ctx.url_path = a.path; } if (a.status != null) { ctx.http_status = a.status; } if (a.clientIp != null) { ctx.client_ip = a.clientIp; } if (a.durationMs != null) { ctx.duration_ms = a.durationMs; } if (a.request != null && a.request instanceof Map) { def r = a.request; ctx.http_method = r.method; ctx.url_path = r.uri; ctx.client_ip = r.client_ip; ctx.http_host = r.host; if (r.headers != null && r.headers[\"X-Correlation-Id\"] != null) { ctx.correlation_id = r.headers[\"X-Correlation-Id\"][0]; } if (a.duration != null) { ctx.duration_ms = (long) (a.duration * 1000); } } if (a.loggerName != null) { ctx.logger = a.loggerName; ctx.message_text = a.message; } if (ctx.message_text == null) { ctx.message_text = ctx.message; }"
    } },
    { "kv": {
        "if": "ctx.logger == \"org.keycloak.events\"",
        "field": "message_text",
        "target_field": "keycloak_event",
        "field_split": ", (?=[a-zA-Z_]+=)",
        "value_split": "=",
        "trim_value": "\"",
        "ignore_failure": true
    } },
    { "set": { "if": "ctx.keycloak_event?.ipAddress != null", "field": "client_ip", "copy_from": "keycloak_event.ipAddress" } },
    { "set": { "if": "ctx.http_status != null && ctx.http_status >= 500", "field": "log_level", "value": "ERROR" } },
    { "set": { "if": "ctx.http_status != null && ctx.http_status >= 400 && ctx.http_status < 500 && ctx.log_level == \"INFO\"", "field": "log_level", "value": "WARN" } },
    { "set": { "if": "ctx.keycloak_event?.error != null", "field": "log_level", "value": "WARN" } },
    { "remove": { "field": "message", "if": "ctx.app != null", "ignore_missing": true } }
  ],
  "on_failure": [ { "set": { "field": "pipeline_error", "value": "{{ _ingest.on_failure_message }}" } } ]
}'

# ---- 4. data stream template ----
es PUT /_index_template/logs-cafeteria '{
  "index_patterns": ["logs-cafeteria-*"],
  "data_stream": {},
  "priority": 500,
  "template": {
    "settings": {
      "number_of_shards": 1,
      "number_of_replicas": 0,
      "index.lifecycle.name": "cafeteria-logs",
      "index.default_pipeline": "cafeteria-logs",
      "index.mapping.total_fields.limit": 1000
    },
    "mappings": {
      "dynamic_templates": [
        { "strings": { "match_mapping_type": "string", "mapping": { "type": "keyword", "ignore_above": 1024 } } }
      ],
      "properties": {
        "@timestamp":     { "type": "date" },
        "service":        { "properties": { "name": { "type": "keyword" } } },
        "log_level":      { "type": "keyword" },
        "correlation_id": { "type": "keyword" },
        "http_method":    { "type": "keyword" },
        "http_host":      { "type": "keyword" },
        "url_path":       { "type": "keyword" },
        "http_status":    { "type": "integer" },
        "duration_ms":    { "type": "long" },
        "client_ip":      { "type": "ip", "ignore_malformed": true },
        "logger":         { "type": "keyword" },
        "message_text":   { "type": "text" },
        "message":        { "type": "text" },
        "keycloak_event": { "type": "object", "dynamic": true },
        "app":            { "type": "flattened", "ignore_above": 2048 },
        "pipeline_error": { "type": "keyword" }
      }
    }
  }
}'

# ---- 5. Kibana: data view + saved searches ----
echo "Waiting for Kibana..."
until curl -s "${AUTH[@]}" "$KB/api/status" | grep -q '"level":"available"'; do sleep 10; done

kb POST /api/data_views/data_view '{
  "override": true,
  "data_view": { "id": "cafeteria-logs", "title": "logs-cafeteria-*", "name": "Plataforma cafetería - logs", "timeFieldName": "@timestamp" }
}'
kb POST /api/data_views/default '{"data_view_id":"cafeteria-logs","force":true}'

search() { # id title kql columns
  kb POST "/api/saved_objects/search/$1?overwrite=true" "{
    \"attributes\": {
      \"title\": \"$2\",
      \"columns\": $4,
      \"sort\": [[\"@timestamp\", \"desc\"]],
      \"kibanaSavedObjectMeta\": { \"searchSourceJSON\": \"{\\\"query\\\":{\\\"query\\\":\\\"$3\\\",\\\"language\\\":\\\"kuery\\\"},\\\"filter\\\":[],\\\"indexRefName\\\":\\\"kibanaSavedObjectMeta.searchSourceJSON.index\\\"}\" }
    },
    \"references\": [{ \"name\": \"kibanaSavedObjectMeta.searchSourceJSON.index\", \"type\": \"index-pattern\", \"id\": \"cafeteria-logs\" }]
  }"
}

search all-requests "Peticiones por el gateway" "service.name : caddy and http_status : *" '["http_method","url_path","http_status","duration_ms","client_ip","correlation_id"]'
search errors "Errores y rechazos (4xx/5xx, WARN/ERROR)" "log_level : (WARN or ERROR)" '["service.name","log_level","http_status","url_path","message_text","correlation_id"]'
search keycloak-events "Eventos de Keycloak (login, registro, errores)" "logger : org.keycloak.events" '["keycloak_event.type","keycloak_event.clientId","keycloak_event.error","client_ip","keycloak_event.userId"]'
search auth-service "Servicio de autenticación" "service.name : auth" '["http_method","url_path","http_status","duration_ms","client_ip","correlation_id"]'
search security "Seguridad: credenciales inválidas, Unicode y rate limit" "keycloak_event.type : LOGIN_ERROR or http_status : 429 or app.msg : *Unicode* or url_path : *register* and http_status >= 400" '["service.name","url_path","http_status","keycloak_event.error","client_ip","correlation_id"]'

echo "Log platform ready: https://${LOGIN_HOST}/logs"
