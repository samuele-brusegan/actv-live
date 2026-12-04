<?php
/*
 * Copyright (c) 2025. Brusegan Samuele, Davanzo Andrea
 * Questo file fa parte di actv-live ed è rilasciato
 * sotto la licenza MIT. Vedere il file LICENSE per i dettagli.
 */

/**
 * Converts an associative array to an HTML table.
 *
 * @param array $array The data to convert.
 * @return string The HTML table.
 */
function associativeArrayToTable(array $array) {
    if (count($array) == 0) {
        return "<p>Nessun risultato</p>";
    }

    $tableStr = "<p>" . count($array) . " risultati</p>";

    $tableStr .= "<table class='table'>";

    $tripKeys = array_keys($array[0]);

    $tableStr .= "<tr>";
    foreach ($tripKeys as $key) {
        $tableStr .= "<th>{$key}</th>";
    }
    $tableStr .= "</tr>";

    foreach ($array as $trip) {
        $tableStr .= "<tr>";
        for ($i = 0; $i < count($trip); $i++) {
            $tableStr .= "<td>{$trip[$tripKeys[$i]]}</td>";
        }
        $tableStr .= "</tr>";
    }

    $tableStr .= "</table>";
    return $tableStr;
}

/**
 * Converts a stop/station name into a URL-safe slug (lowercase ASCII, dashes).
 * Used for SEO-friendly URLs like /fermata/piazzale-roma.
 */
function actv_slugify(string $name): string {
    static $map = [
        'à'=>'a','á'=>'a','â'=>'a','ä'=>'a','è'=>'e','é'=>'e','ê'=>'e','ë'=>'e',
        'ì'=>'i','í'=>'i','î'=>'i','ï'=>'i','ò'=>'o','ó'=>'o','ô'=>'o','ö'=>'o',
        'ù'=>'u','ú'=>'u','û'=>'u','ü'=>'u','ç'=>'c','ñ'=>'n','ß'=>'ss',
        "'"=>'','’'=>'','`'=>'',
    ];
    $s = strtr(mb_strtolower(trim($name), 'UTF-8'), $map);
    $s = preg_replace('/[^a-z0-9]+/', '-', $s);
    return trim((string) $s, '-');
}

/**
 * Translates a key using the active language (see I18n).
 */
function t(string $key, array $replace = []): string {
    return I18n::t($key, $replace);
}

/**
 * Escapes a translated string for HTML attribute/text contexts.
 */
function te(string $key, array $replace = []): string {
    return htmlspecialchars(I18n::t($key, $replace), ENT_QUOTES, 'UTF-8');
}
