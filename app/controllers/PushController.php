<?php
final class PushController
{
    public function subscription(): void
    {
        require_once BASE_PATH . '/app/services/PushStore.php';
        $store = new PushStore(BASE_PATH . '/data/web-push');
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        try {
            if ($_SERVER['REQUEST_METHOD'] === 'GET') {
                echo json_encode(['key' => $store->ready() ? $store->keys()['publicKey'] : null]);
                return;
            }
            if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_BUSSOLA_PUSH'] ?? '') !== '1'
                || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin'
                || ($_SERVER['CONTENT_TYPE'] ?? '') !== 'application/json') {
                http_response_code(403);
                return;
            }
            $data = json_decode(file_get_contents('php://input', false, null, 0, 16385), true);
            if (!is_array($data) || ($_SERVER['CONTENT_LENGTH'] ?? 0) > 16384) throw new InvalidArgumentException();
            if ((!empty($data['stops']) || !empty($data['ride'])) && !$store->ready()) {
                http_response_code(503);
                return;
            }
            $store->save($data);
            echo '{"ok":true}';
        } catch (InvalidArgumentException $e) {
            http_response_code(400);
            echo '{"ok":false}';
        } catch (Throwable $e) {
            http_response_code(503);
            echo '{"ok":false}';
        }
    }
}
