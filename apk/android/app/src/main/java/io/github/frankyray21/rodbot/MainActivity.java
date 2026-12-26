package io.github.frankyray21.rodbot;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * Bouton ou geste « Retour » du téléphone. Il fait reculer la page, comme dans un navigateur : app.js (retourRecu) et le simulateur
 * ferment alors la fenêtre ouverte, ou reviennent d'un écran. À l'accueil, il n'y a plus rien derrière : l'app quitte l'écran.
 * Sans ceci, Android quittait l'app depuis n'importe quel écran, et une signature en cours était perdue : Capacitor ne s'en occupe pas.
 *
 * Ne pas passer par onBackPressed() : une app qui vise Android 16 (targetSdkVersion 36) ne le reçoit plus.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // Pas de pont : appareil sans WebView, Capacitor n'affiche qu'un message.
                WebView page = getBridge() == null ? null : getBridge().getWebView();
                if (page != null && page.canGoBack()) page.goBack();
                else moveTaskToBack(true);   // l'app reste prête : avant Android 12, la fermer l'aurait fait recharger
            }
        });
    }
}
