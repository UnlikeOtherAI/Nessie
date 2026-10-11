package main

// AX hierarchy and name provenance stay private to the observation projection.
// Compute this against the entire tree before applying node or text bounds.
type snapshotAXValue struct {
	Value        string `json:"value"`
	RelatedNodes []struct {
		BackendDOMNodeID int `json:"backendDOMNodeId"`
	} `json:"relatedNodes"`
}
type snapshotAXName struct {
	Value   string `json:"value"`
	Sources []struct {
		Type              string           `json:"type"`
		Superseded        bool             `json:"superseded"`
		Value             *snapshotAXValue `json:"value"`
		AttributeValue    *snapshotAXValue `json:"attributeValue"`
		NativeSourceValue *snapshotAXValue `json:"nativeSourceValue"`
	} `json:"sources"`
}
type snapshotAXNode struct {
	NodeID           string          `json:"nodeId"`
	ParentID         string          `json:"parentId"`
	BackendDOMNodeID int             `json:"backendDOMNodeId"`
	Name             snapshotAXName  `json:"name"`
	Role             snapshotAXValue `json:"role"`
	Value            snapshotAXValue `json:"value"`
	Properties       []struct {
		Name  string `json:"name"`
		Value struct {
			Value any `json:"value"`
		} `json:"value"`
	} `json:"properties"`
}
type snapshotAXMetadata struct {
	excluded bool
	name     *string
}

func snapshotEditable(node snapshotAXNode) bool {
	if node.Role.Value == "textbox" {
		return true
	}
	for _, property := range node.Properties {
		if property.Name == "editable" && (property.Value.Value == "plaintext" || property.Value.Value == "richtext") {
			return true
		}
	}
	return false
}
func accessibilitySnapshotMetadata(nodes []snapshotAXNode) map[string]snapshotAXMetadata {
	byID := map[string]snapshotAXNode{}
	editing := map[string]bool{}
	excluded := map[string]bool{}
	contaminated := map[string]bool{}
	for _, node := range nodes {
		byID[node.NodeID] = node
		if snapshotEditable(node) {
			editing[node.NodeID] = true
			contaminated[node.NodeID] = true
		}
	}
	for _, node := range nodes {
		visited := map[string]bool{}
		parent := node.ParentID
		for parent != "" && !visited[parent] {
			visited[parent] = true
			if editing[parent] {
				excluded[node.NodeID] = true
			}
			if editing[node.NodeID] {
				contaminated[parent] = true
			}
			parent = byID[parent].ParentID
		}
		if editing[node.NodeID] && (node.Role.Value == "StaticText" || node.Role.Value == "InlineTextBox") {
			excluded[node.NodeID] = true
		}
	}
	privateDOM := map[int]bool{}
	for _, node := range nodes {
		if editing[node.NodeID] || excluded[node.NodeID] {
			privateDOM[node.BackendDOMNodeID] = true
		}
	}
	delete(privateDOM, 0)
	result := map[string]snapshotAXMetadata{}
	for _, node := range nodes {
		if excluded[node.NodeID] {
			result[node.NodeID] = snapshotAXMetadata{excluded: true}
			continue
		}
		unsafe := contaminated[node.NodeID] && len(node.Name.Sources) == 0
		for _, source := range node.Name.Sources {
			if source.Superseded || source.Value == nil {
				continue
			}
			if source.Type == "contents" && contaminated[node.NodeID] {
				unsafe = true
			}
			for _, value := range []*snapshotAXValue{source.Value, source.AttributeValue, source.NativeSourceValue} {
				if value != nil {
					for _, related := range value.RelatedNodes {
						if privateDOM[related.BackendDOMNodeID] {
							unsafe = true
						}
					}
				}
			}
		}
		if unsafe {
			empty := ""
			result[node.NodeID] = snapshotAXMetadata{name: &empty}
		}
	}
	return result
}
