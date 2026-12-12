"""Rebuild the GA4 Full tool contracts from Google's four REST Discovery documents.

Supply a directory containing <service>-<version>.json to use reviewed local copies.
With no directory argument, fetch the documents from Google's discovery endpoints.
"""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.request import urlopen


def schema(node, prefix):
    if "$ref" in node:
        return {"$ref": "#/$defs/" + node["$ref"].removeprefix(prefix)}
    result = {"type": node.get("type", "object")}
    if result["type"] == "array":
        result["items"] = schema(node["items"], prefix)
    elif result["type"] == "object":
        props = node.get("properties", {})
        result["properties"] = {
            key: schema(value, prefix) for key, value in sorted(props.items())
            if not value.get("readOnly") and not value.get("description", "").startswith("Output only.")
        }
        extra = node.get("additionalProperties")
        result["additionalProperties"] = schema(extra, prefix) if extra else False
    for key in ("enum", "pattern"):
        if key in node:
            result[key] = node[key]
    if node.get("format") in ("int64", "uint64") and result["type"] == "string":
        result["pattern"] = "^-?[0-9]+$" if node["format"] == "int64" else "^[0-9]+$"
    if node.get("repeated"):
        result = {"type": "array", "items": result}
    return result


def methods(root):
    yield from root.get("methods", {}).values()
    for resource in root.get("resources", {}).values():
        yield from methods(resource)


def build(service, version):
    filename = service + "-" + version + ".json"
    url = "https://" + service + ".googleapis.com/$discovery/rest?version=" + version
    raw = (Path(sys.argv[1]) / filename).read_bytes() if len(sys.argv) > 1 else urlopen(url, timeout=30).read()
    doc = json.loads(raw)
    if doc["name"] != service or doc["version"] != version or doc["rootUrl"] != "https://" + service + ".googleapis.com/":
        raise ValueError("Unexpected discovery document " + filename)
    prefix = "GoogleAnalytics" + ("Admin" if service == "analyticsadmin" else "Data") + version.capitalize()
    definitions = {}
    routes = {}
    for method in sorted(methods(doc), key=lambda m: m["id"]):
        name = method["id"].split(".", 1)[1]
        path = method["path"]
        if not path.startswith(version + "/") or not re.fullmatch(r"[A-Za-z0-9/+{}:_-]+", path):
            raise ValueError("Unexpected path " + path)
        parameters = {}
        for key, field in sorted(method.get("parameters", {}).items()):
            parameters[key] = {"at": field["location"], "schema": schema(field, prefix)}
            if field.get("required"):
                parameters[key]["required"] = True
        route = {"method": method["httpMethod"], "path": path, "params": parameters,
                 "scopes": sorted(s.removeprefix("https://www.googleapis.com/auth/") for s in method["scopes"])}
        if "request" in method:
            route["body"] = method["request"]["$ref"].removeprefix(prefix)
        routes[name] = route
    # Include only schemas reachable from request bodies. A response schema never widens an input.
    def add(name):
        if name in definitions:
            return
        source = doc["schemas"].get(prefix + name, doc["schemas"].get(name))
        definitions[name] = schema(source, prefix)
        for ref in re.findall(r'"#/[\$]defs/([A-Za-z0-9_]+)"', json.dumps(definitions[name])):
            add(ref)
    for route in routes.values():
        if "body" in route:
            add(route["body"])
    return {"source": url, "revision": doc["revision"], "sha256": hashlib.sha256(raw).hexdigest(),
            "service": service, "version": version, "methods": routes, "schemas": dict(sorted(definitions.items()))}


output = Path(__file__).resolve().parents[1] / "src/providers/google-analytics-discovery.json"
contracts = [build(service, version) for service in ("analyticsadmin", "analyticsdata") for version in ("v1beta", "v1alpha")]
output.write_text(json.dumps(contracts, ensure_ascii=True, indent=2) + "\n", encoding="utf-8", newline="\n")
