"""Build the Full Stripe tools from the versioned public SDK contract.

Pass a local copy of the pinned specification to regenerate without a network connection.
"""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.request import urlopen


REVISION = "ba85253e4a8afb454d69bde37525b359cc0d1553"
SOURCE = f"https://raw.githubusercontent.com/stripe/openapi/{REVISION}/latest/openapi.spec3.sdk.json"
VERSION = "2026-11-18.endive"
OUTPUT = Path(__file__).resolve().parents[1] / "src/providers/stripe-discovery.json"


def compile_contract(document):
    if document["info"]["version"] != VERSION:
        raise ValueError("Unexpected Stripe API version")
    components = document["components"]["schemas"]
    definitions = {}
    operations = []
    names = set()

    def schema(node):
        if isinstance(node, bool):
            return node
        if "$ref" in node:
            ref = node["$ref"].removeprefix("#/components/schemas/")
            if ref not in components:
                raise ValueError("Unknown Stripe schema " + ref)
            if ref not in definitions:
                definitions[ref] = {}
                definitions[ref] = schema(components[ref])
            return {"$ref": "#/$defs/" + ref}
        result = {key: node[key] for key in (
            "type", "minimum", "maximum", "maxLength", "minLength", "pattern", "enum",
            "minItems", "maxItems", "uniqueItems",
        ) if key in node}
        for key in ("allOf", "anyOf", "oneOf"):
            if key in node:
                result[key] = [schema(option) for option in node[key]]
        if "items" in node:
            result["items"] = schema(node["items"])
        if "properties" in node:
            properties = {key: schema(val) for key, val in sorted(node["properties"].items()) if not val.get("readOnly")}
            result["properties"] = properties
            result["additionalProperties"] = schema(node.get("additionalProperties", False))
            required = [key for key in node.get("required", []) if key in properties]
            if required:
                result["required"] = required
        elif "additionalProperties" in node:
            result["additionalProperties"] = schema(node["additionalProperties"])
        if node.get("nullable"):
            return {"anyOf": [result, {"type": "null"}]}
        return result

    for path, methods in sorted(document["paths"].items()):
        if not re.fullmatch(r"/v[12]/[A-Za-z0-9_/{}/-]+", path):
            raise ValueError("Unexpected Stripe route " + path)
        for method, operation in sorted(methods.items()):
            if method not in ("get", "post", "delete"):
                raise ValueError("Unexpected Stripe method " + method)
            op_id = operation["operationId"]
            name = "api_" + op_id
            if len(name) > 64:
                name = name[:53] + "_" + hashlib.sha256(op_id.encode()).hexdigest()[:10]
            if name in names or not re.fullmatch(r"[A-Za-z0-9_]+", name):
                raise ValueError("Invalid Stripe tool name " + name)
            names.add(name)
            host = operation.get("servers", document["servers"])[0]["url"].rstrip("/")
            if host not in ("https://api.stripe.com", "https://files.stripe.com", "https://meter-events.stripe.com"):
                raise ValueError("Unknown Stripe destination " + host)
            props = {}
            required = []
            path_names = []
            query_names = []
            for parameter in operation.get("parameters", []):
                key = parameter["name"]
                if parameter["in"] == "path":
                    props[key] = {"type": "string", "pattern": "^[a-zA-Z0-9_-]{1,255}$"}
                    path_names.append(key)
                elif parameter["in"] == "query":
                    props[key] = schema(parameter["schema"])
                    query_names.append(key)
                else:
                    raise ValueError("Unknown Stripe parameter location")
                if parameter.get("required"):
                    required.append(key)
            if sorted(re.findall(r"\{(\w+)\}", path)) != sorted(path_names):
                raise ValueError("Unbound Stripe route " + path)
            media = operation.get("requestBody", {}).get("content", {})
            encoding = None
            if method != "get" and media:
                mime, content = next(iter(media.items()))
                encoding = {"application/x-www-form-urlencoded": "form", "application/json": "json",
                            "multipart/form-data": "multipart"}[mime]
                body = schema(content["schema"])
                if encoding == "multipart":
                    body["properties"]["file"] = {"type": "string", "pattern": "^[0-9a-fA-F-]{36}$",
                        "description": "Nessie attachment ID for the file to upload."}
                if body.get("properties") or body.get("additionalProperties") or "$ref" in body:
                    props["body"] = body
                    if body.get("required") or operation["requestBody"].get("required"):
                        required.append("body")
            if method == "post":
                props["idempotencyKey"] = {"type": "string", "pattern": "^[a-zA-Z0-9_-]{8,200}$",
                    "description": "One key per intended change. Reuse it when retrying the same request."}
                required.append("idempotencyKey")
            input_schema = {"type": "object", "properties": props, "additionalProperties": False}
            if required:
                input_schema["required"] = required
            route = {"name": name, "method": method.upper(), "path": path, "title": operation.get("summary") or re.sub(r"(?<!^)(?=[A-Z])", " ", op_id),
                     "schema": input_schema}
            if host != "https://api.stripe.com":
                route["host"] = host
            if encoding and "body" in props:
                route["encoding"] = encoding
            if query_names:
                route["query"] = query_names
            result_media = operation["responses"]["200"].get("content", {})
            if "application/json" not in result_media:
                if set(result_media) != {"application/pdf"}:
                    raise ValueError("Unexpected Stripe response media type")
                route["pdf"] = True
                props["offset"] = {"type": "integer", "minimum": 0, "description": "Byte offset for this PDF chunk."}
                props["length"] = {"type": "integer", "minimum": 1, "maximum": 16384,
                                   "description": "Number of bytes to return, encoded as base64."}
            operations.append(route)
    return {"version": VERSION, "source": SOURCE, "schemas": definitions, "operations": operations}


raw = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else urlopen(SOURCE, timeout=60).read()
contract = compile_contract(json.loads(raw))
contract["sha256"] = hashlib.sha256(raw).hexdigest()
# One operation per line keeps changes reviewable without duplicating OpenAPI descriptions and examples.
with OUTPUT.open("w", encoding="utf-8", newline="\n") as output:
    output.write("{\n")
    for key in ("version", "source", "sha256", "schemas"):
        output.write('  "' + key + '": ' + json.dumps(contract[key], separators=(",", ":")) + ",\n")
    output.write('  "operations": [\n')
    output.write(",\n".join("    " + json.dumps(op, separators=(",", ":")) for op in contract["operations"]))
    output.write("\n  ]\n}\n")
