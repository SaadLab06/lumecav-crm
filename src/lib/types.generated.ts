export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          operationName?: string
          query?: string
          variables?: Json
          extensions?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      acces: {
        Row: {
          created_at: string
          ecran: string
          niveau: Database["public"]["Enums"]["niveau_acces"]
          role: Database["public"]["Enums"]["role_app"]
        }
        Insert: {
          created_at?: string
          ecran: string
          niveau?: Database["public"]["Enums"]["niveau_acces"]
          role: Database["public"]["Enums"]["role_app"]
        }
        Update: {
          created_at?: string
          ecran?: string
          niveau?: Database["public"]["Enums"]["niveau_acces"]
          role?: Database["public"]["Enums"]["role_app"]
        }
        Relationships: []
      }
      action_log: {
        Row: {
          acteur: string | null
          acteur_role: Database["public"]["Enums"]["role_app"] | null
          action: string | null
          annule_le: string | null
          annule_par: string | null
          created_at: string
          externe: string | null
          id: number
          inverse: Json | null
          scope_id: string | null
          scope_type: string | null
          scope_version: number | null
        }
        Insert: {
          acteur?: string | null
          acteur_role?: Database["public"]["Enums"]["role_app"] | null
          action?: string | null
          annule_le?: string | null
          annule_par?: string | null
          created_at?: string
          externe?: string | null
          id?: number
          inverse?: Json | null
          scope_id?: string | null
          scope_type?: string | null
          scope_version?: number | null
        }
        Update: {
          acteur?: string | null
          acteur_role?: Database["public"]["Enums"]["role_app"] | null
          action?: string | null
          annule_le?: string | null
          annule_par?: string | null
          created_at?: string
          externe?: string | null
          id?: number
          inverse?: Json | null
          scope_id?: string | null
          scope_type?: string | null
          scope_version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "action_log_acteur_fkey"
            columns: ["acteur"]
            isOneToOne: false
            referencedRelation: "profil"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "action_log_annule_par_fkey"
            columns: ["annule_par"]
            isOneToOne: false
            referencedRelation: "profil"
            referencedColumns: ["id"]
          },
        ]
      }
      avoir: {
        Row: {
          ajoute_par: Database["public"]["Enums"]["role_app"] | null
          cmd_id: string
          created_at: string
          date: string | null
          fichier: string | null
          id: string
          montant: number | null
          motif: string | null
        }
        Insert: {
          ajoute_par?: Database["public"]["Enums"]["role_app"] | null
          cmd_id: string
          created_at?: string
          date?: string | null
          fichier?: string | null
          id?: string
          montant?: number | null
          motif?: string | null
        }
        Update: {
          ajoute_par?: Database["public"]["Enums"]["role_app"] | null
          cmd_id?: string
          created_at?: string
          date?: string | null
          fichier?: string | null
          id?: string
          montant?: number | null
          motif?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "avoir_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande"
            referencedColumns: ["id"]
          },
        ]
      }
      box_composition: {
        Row: {
          box_produit_id: string
          created_at: string
          date: string | null
          id: string
          lignes: Json | null
          par: Database["public"]["Enums"]["role_app"] | null
        }
        Insert: {
          box_produit_id: string
          created_at?: string
          date?: string | null
          id?: string
          lignes?: Json | null
          par?: Database["public"]["Enums"]["role_app"] | null
        }
        Update: {
          box_produit_id?: string
          created_at?: string
          date?: string | null
          id?: string
          lignes?: Json | null
          par?: Database["public"]["Enums"]["role_app"] | null
        }
        Relationships: [
          {
            foreignKeyName: "box_composition_box_produit_id_fkey"
            columns: ["box_produit_id"]
            isOneToOne: false
            referencedRelation: "box_produit"
            referencedColumns: ["id"]
          },
        ]
      }
      box_produit: {
        Row: {
          created_at: string
          id: string
          id_woo: string | null
          nom: string | null
          type: string | null
        }
        Insert: {
          created_at?: string
          id: string
          id_woo?: string | null
          nom?: string | null
          type?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          id_woo?: string | null
          nom?: string | null
          type?: string | null
        }
        Relationships: []
      }
      commande: {
        Row: {
          annulee_le: string | null
          cases: Json
          comparaisons: Json | null
          created_at: string
          cree_par: Database["public"]["Enums"]["role_app"] | null
          date_cloture: string | null
          date_creation: string
          date_facture: string | null
          date_paiement: string | null
          date_reception: string | null
          devis_fichier: string | null
          double_check: string | null
          expedie_le: string | null
          expedie_par: Database["public"]["Enums"]["role_app"] | null
          facture_fichier: string | null
          facture_presente: string | null
          fournisseur_id: string | null
          fournisseur_lu: string | null
          fournisseur_valide: boolean
          iban_lu: string | null
          id: string
          illisible: boolean
          lignes_validees: boolean
          livraison_attendue: string | null
          mode: string | null
          montant: number | null
          paye_par: Database["public"]["Enums"]["role_app"] | null
          preuve_virement: string | null
          probleme: Json | null
          statut: Database["public"]["Enums"]["statut_commande"]
          tracking: string | null
          tracking_capture: string | null
          verifie_le: string | null
          verifie_par: Database["public"]["Enums"]["role_app"] | null
          version: number
        }
        Insert: {
          annulee_le?: string | null
          cases?: Json
          comparaisons?: Json | null
          created_at?: string
          cree_par?: Database["public"]["Enums"]["role_app"] | null
          date_cloture?: string | null
          date_creation: string
          date_facture?: string | null
          date_paiement?: string | null
          date_reception?: string | null
          devis_fichier?: string | null
          double_check?: string | null
          expedie_le?: string | null
          expedie_par?: Database["public"]["Enums"]["role_app"] | null
          facture_fichier?: string | null
          facture_presente?: string | null
          fournisseur_id?: string | null
          fournisseur_lu?: string | null
          fournisseur_valide?: boolean
          iban_lu?: string | null
          id: string
          illisible?: boolean
          lignes_validees?: boolean
          livraison_attendue?: string | null
          mode?: string | null
          montant?: number | null
          paye_par?: Database["public"]["Enums"]["role_app"] | null
          preuve_virement?: string | null
          probleme?: Json | null
          statut: Database["public"]["Enums"]["statut_commande"]
          tracking?: string | null
          tracking_capture?: string | null
          verifie_le?: string | null
          verifie_par?: Database["public"]["Enums"]["role_app"] | null
          version?: number
        }
        Update: {
          annulee_le?: string | null
          cases?: Json
          comparaisons?: Json | null
          created_at?: string
          cree_par?: Database["public"]["Enums"]["role_app"] | null
          date_cloture?: string | null
          date_creation?: string
          date_facture?: string | null
          date_paiement?: string | null
          date_reception?: string | null
          devis_fichier?: string | null
          double_check?: string | null
          expedie_le?: string | null
          expedie_par?: Database["public"]["Enums"]["role_app"] | null
          facture_fichier?: string | null
          facture_presente?: string | null
          fournisseur_id?: string | null
          fournisseur_lu?: string | null
          fournisseur_valide?: boolean
          iban_lu?: string | null
          id?: string
          illisible?: boolean
          lignes_validees?: boolean
          livraison_attendue?: string | null
          mode?: string | null
          montant?: number | null
          paye_par?: Database["public"]["Enums"]["role_app"] | null
          preuve_virement?: string | null
          probleme?: Json | null
          statut?: Database["public"]["Enums"]["statut_commande"]
          tracking?: string | null
          tracking_capture?: string | null
          verifie_le?: string | null
          verifie_par?: Database["public"]["Enums"]["role_app"] | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "commande_fournisseur_id_fkey"
            columns: ["fournisseur_id"]
            isOneToOne: false
            referencedRelation: "fournisseur"
            referencedColumns: ["id"]
          },
        ]
      }
      echantillon: {
        Row: {
          aspect: string | null
          commentaire: string | null
          created_at: string
          gout: string | null
          id: string
          menu: string | null
          nom: string | null
          note: number | null
          odeur: string | null
          rang: number | null
          reception_id: string
          taille: string | null
          type: string | null
        }
        Insert: {
          aspect?: string | null
          commentaire?: string | null
          created_at?: string
          gout?: string | null
          id?: string
          menu?: string | null
          nom?: string | null
          note?: number | null
          odeur?: string | null
          rang?: number | null
          reception_id: string
          taille?: string | null
          type?: string | null
        }
        Update: {
          aspect?: string | null
          commentaire?: string | null
          created_at?: string
          gout?: string | null
          id?: string
          menu?: string | null
          nom?: string | null
          note?: number | null
          odeur?: string | null
          rang?: number | null
          reception_id?: string
          taille?: string | null
          type?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "echantillon_reception_id_fkey"
            columns: ["reception_id"]
            isOneToOne: false
            referencedRelation: "reception"
            referencedColumns: ["id"]
          },
        ]
      }
      fiche_produit: {
        Row: {
          controle2: Json | null
          created_at: string
          id_woo: string | null
          lien_wp: string | null
          ligne_id: string
          prix: Json | null
          prix_date: string | null
          prix_etat: string
          prix_propose_par: Database["public"]["Enums"]["role_app"] | null
          prix_valide_par: Database["public"]["Enums"]["role_app"] | null
          statut: Database["public"]["Enums"]["statut_fiche"]
          statut_depuis: string | null
          thread: string | null
          verif_ia: Json | null
          version: number
        }
        Insert: {
          controle2?: Json | null
          created_at?: string
          id_woo?: string | null
          lien_wp?: string | null
          ligne_id: string
          prix?: Json | null
          prix_date?: string | null
          prix_etat?: string
          prix_propose_par?: Database["public"]["Enums"]["role_app"] | null
          prix_valide_par?: Database["public"]["Enums"]["role_app"] | null
          statut?: Database["public"]["Enums"]["statut_fiche"]
          statut_depuis?: string | null
          thread?: string | null
          verif_ia?: Json | null
          version?: number
        }
        Update: {
          controle2?: Json | null
          created_at?: string
          id_woo?: string | null
          lien_wp?: string | null
          ligne_id?: string
          prix?: Json | null
          prix_date?: string | null
          prix_etat?: string
          prix_propose_par?: Database["public"]["Enums"]["role_app"] | null
          prix_valide_par?: Database["public"]["Enums"]["role_app"] | null
          statut?: Database["public"]["Enums"]["statut_fiche"]
          statut_depuis?: string | null
          thread?: string | null
          verif_ia?: Json | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "fiche_produit_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: true
            referencedRelation: "ligne"
            referencedColumns: ["id"]
          },
        ]
      }
      fin_de_sachet: {
        Row: {
          attendu_g: number | null
          batch: string | null
          created_at: string
          date: string | null
          ecart_g: number | null
          id: string
          qui: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo: string | null
          reponse: string | null
          sachet_id: string | null
          sachets: number | null
          small_g: number | null
          trim_g: number | null
        }
        Insert: {
          attendu_g?: number | null
          batch?: string | null
          created_at?: string
          date?: string | null
          ecart_g?: number | null
          id?: string
          qui?: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo?: string | null
          reponse?: string | null
          sachet_id?: string | null
          sachets?: number | null
          small_g?: number | null
          trim_g?: number | null
        }
        Update: {
          attendu_g?: number | null
          batch?: string | null
          created_at?: string
          date?: string | null
          ecart_g?: number | null
          id?: string
          qui?: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo?: string | null
          reponse?: string | null
          sachet_id?: string | null
          sachets?: number | null
          small_g?: number | null
          trim_g?: number | null
        }
        Relationships: []
      }
      fournisseur: {
        Row: {
          commentaire: string | null
          created_at: string
          expediteurs: string[]
          iban: string | null
          id: string
          nom: string
          tel: string | null
        }
        Insert: {
          commentaire?: string | null
          created_at?: string
          expediteurs?: string[]
          iban?: string | null
          id: string
          nom: string
          tel?: string | null
        }
        Update: {
          commentaire?: string | null
          created_at?: string
          expediteurs?: string[]
          iban?: string | null
          id?: string
          nom?: string
          tel?: string | null
        }
        Relationships: []
      }
      journal: {
        Row: {
          ancienne: string | null
          cmd_id: string | null
          col: string | null
          created_at: string
          heure: string | null
          id: number
          ligne_id: string | null
          nouvelle: string | null
          objet: string | null
          quand: string | null
          qui: Database["public"]["Enums"]["acteur"] | null
          quoi: string | null
          reception_id: string | null
        }
        Insert: {
          ancienne?: string | null
          cmd_id?: string | null
          col?: string | null
          created_at?: string
          heure?: string | null
          id?: number
          ligne_id?: string | null
          nouvelle?: string | null
          objet?: string | null
          quand?: string | null
          qui?: Database["public"]["Enums"]["acteur"] | null
          quoi?: string | null
          reception_id?: string | null
        }
        Update: {
          ancienne?: string | null
          cmd_id?: string | null
          col?: string | null
          created_at?: string
          heure?: string | null
          id?: number
          ligne_id?: string | null
          nouvelle?: string | null
          objet?: string | null
          quand?: string | null
          qui?: Database["public"]["Enums"]["acteur"] | null
          quoi?: string | null
          reception_id?: string | null
        }
        Relationships: []
      }
      ligne: {
        Row: {
          analyse: string | null
          analyse_fichier: string | null
          attend_nom: boolean
          batch: string | null
          caracteristiques: Json | null
          carton_de_cote: boolean
          categorie: string | null
          checklist: Json | null
          cmd_id: string
          commentaire: string | null
          commentaire_lukasz: string | null
          controle_le: string | null
          created_at: string
          date_creation_ligne: string | null
          double_check: string | null
          etiquettes_imprimees: string | null
          etiquettes_recollees: string | null
          etiquettes_recoller: boolean
          etiquettes_sans_ref: boolean
          facture_presente: string | null
          grammage_sachet: number | null
          id: string
          litige_tranche_le: string | null
          motifs: string[] | null
          nom_propose_date: string | null
          nom_propose_id: string | null
          nouveau: string | null
          pesee_rec_id: string | null
          photo_produit: string | null
          presence: string | null
          pret_a_produire: string | null
          prix_achat_g: number | null
          quantite_kg: number | null
          quantite_manquante_kg: number | null
          quantite_recue_kg: number | null
          ref_cbdoo: string | null
          ref_fournisseur: string
          repartition: Json | null
          sachets_com: string | null
          sachets_diff: string | null
          sachets_etiquetes: string | null
          trouve: Json | null
          type_produit: string | null
          version: number
        }
        Insert: {
          analyse?: string | null
          analyse_fichier?: string | null
          attend_nom?: boolean
          batch?: string | null
          caracteristiques?: Json | null
          carton_de_cote?: boolean
          categorie?: string | null
          checklist?: Json | null
          cmd_id: string
          commentaire?: string | null
          commentaire_lukasz?: string | null
          controle_le?: string | null
          created_at?: string
          date_creation_ligne?: string | null
          double_check?: string | null
          etiquettes_imprimees?: string | null
          etiquettes_recollees?: string | null
          etiquettes_recoller?: boolean
          etiquettes_sans_ref?: boolean
          facture_presente?: string | null
          grammage_sachet?: number | null
          id?: string
          litige_tranche_le?: string | null
          motifs?: string[] | null
          nom_propose_date?: string | null
          nom_propose_id?: string | null
          nouveau?: string | null
          pesee_rec_id?: string | null
          photo_produit?: string | null
          presence?: string | null
          pret_a_produire?: string | null
          prix_achat_g?: number | null
          quantite_kg?: number | null
          quantite_manquante_kg?: number | null
          quantite_recue_kg?: number | null
          ref_cbdoo?: string | null
          ref_fournisseur: string
          repartition?: Json | null
          sachets_com?: string | null
          sachets_diff?: string | null
          sachets_etiquetes?: string | null
          trouve?: Json | null
          type_produit?: string | null
          version?: number
        }
        Update: {
          analyse?: string | null
          analyse_fichier?: string | null
          attend_nom?: boolean
          batch?: string | null
          caracteristiques?: Json | null
          carton_de_cote?: boolean
          categorie?: string | null
          checklist?: Json | null
          cmd_id?: string
          commentaire?: string | null
          commentaire_lukasz?: string | null
          controle_le?: string | null
          created_at?: string
          date_creation_ligne?: string | null
          double_check?: string | null
          etiquettes_imprimees?: string | null
          etiquettes_recollees?: string | null
          etiquettes_recoller?: boolean
          etiquettes_sans_ref?: boolean
          facture_presente?: string | null
          grammage_sachet?: number | null
          id?: string
          litige_tranche_le?: string | null
          motifs?: string[] | null
          nom_propose_date?: string | null
          nom_propose_id?: string | null
          nouveau?: string | null
          pesee_rec_id?: string | null
          photo_produit?: string | null
          presence?: string | null
          pret_a_produire?: string | null
          prix_achat_g?: number | null
          quantite_kg?: number | null
          quantite_manquante_kg?: number | null
          quantite_recue_kg?: number | null
          ref_cbdoo?: string | null
          ref_fournisseur?: string
          repartition?: Json | null
          sachets_com?: string | null
          sachets_diff?: string | null
          sachets_etiquetes?: string | null
          trouve?: Json | null
          type_produit?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ligne_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ligne_nom_propose_id_fkey"
            columns: ["nom_propose_id"]
            isOneToOne: false
            referencedRelation: "nom_propose"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ligne_pesee_rec_id_fkey"
            columns: ["pesee_rec_id"]
            isOneToOne: false
            referencedRelation: "reception"
            referencedColumns: ["id"]
          },
        ]
      }
      mouvement: {
        Row: {
          batch: string | null
          col: string | null
          commentaire: string | null
          created_at: string
          date: string
          grammes: number
          id: string
          lieu: string | null
          qui: Database["public"]["Enums"]["acteur"] | null
          ref_cbdoo: string
          sachet_id: string | null
          special: boolean
          type: string
        }
        Insert: {
          batch?: string | null
          col?: string | null
          commentaire?: string | null
          created_at?: string
          date: string
          grammes: number
          id?: string
          lieu?: string | null
          qui?: Database["public"]["Enums"]["acteur"] | null
          ref_cbdoo: string
          sachet_id?: string | null
          special?: boolean
          type: string
        }
        Update: {
          batch?: string | null
          col?: string | null
          commentaire?: string | null
          created_at?: string
          date?: string
          grammes?: number
          id?: string
          lieu?: string | null
          qui?: Database["public"]["Enums"]["acteur"] | null
          ref_cbdoo?: string
          sachet_id?: string | null
          special?: boolean
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "mouvement_sachet_id_fkey"
            columns: ["sachet_id"]
            isOneToOne: false
            referencedRelation: "sachet"
            referencedColumns: ["id"]
          },
        ]
      }
      nom_propose: {
        Row: {
          ajoute_par: Database["public"]["Enums"]["role_app"] | null
          batch: string | null
          created_at: string
          date: string | null
          id: string
          nom: string
          origine: string | null
        }
        Insert: {
          ajoute_par?: Database["public"]["Enums"]["role_app"] | null
          batch?: string | null
          created_at?: string
          date?: string | null
          id: string
          nom: string
          origine?: string | null
        }
        Update: {
          ajoute_par?: Database["public"]["Enums"]["role_app"] | null
          batch?: string | null
          created_at?: string
          date?: string | null
          id?: string
          nom?: string
          origine?: string | null
        }
        Relationships: []
      }
      notification: {
        Row: {
          canal: string | null
          cmd_id: string | null
          col: string | null
          created_at: string
          driver: string
          erreur: string | null
          id: string
          ligne_id: string | null
          lignes: string[] | null
          mention: string[] | null
          pour: Database["public"]["Enums"]["role_app"] | null
          pour2: Database["public"]["Enums"]["role_app"] | null
          reception_id: string | null
          sent_at: string | null
          tache_titre: string | null
          tache_type: string | null
          titre: string | null
        }
        Insert: {
          canal?: string | null
          cmd_id?: string | null
          col?: string | null
          created_at?: string
          driver?: string
          erreur?: string | null
          id?: string
          ligne_id?: string | null
          lignes?: string[] | null
          mention?: string[] | null
          pour?: Database["public"]["Enums"]["role_app"] | null
          pour2?: Database["public"]["Enums"]["role_app"] | null
          reception_id?: string | null
          sent_at?: string | null
          tache_titre?: string | null
          tache_type?: string | null
          titre?: string | null
        }
        Update: {
          canal?: string | null
          cmd_id?: string | null
          col?: string | null
          created_at?: string
          driver?: string
          erreur?: string | null
          id?: string
          ligne_id?: string | null
          lignes?: string[] | null
          mention?: string[] | null
          pour?: Database["public"]["Enums"]["role_app"] | null
          pour2?: Database["public"]["Enums"]["role_app"] | null
          reception_id?: string | null
          sent_at?: string | null
          tache_titre?: string | null
          tache_type?: string | null
          titre?: string | null
        }
        Relationships: []
      }
      plan_box: {
        Row: {
          created_at: string
          date: string | null
          depots: Json | null
          id: string
          par: Database["public"]["Enums"]["role_app"] | null
          retraits: Json | null
        }
        Insert: {
          created_at?: string
          date?: string | null
          depots?: Json | null
          id?: string
          par?: Database["public"]["Enums"]["role_app"] | null
          retraits?: Json | null
        }
        Update: {
          created_at?: string
          date?: string | null
          depots?: Json | null
          id?: string
          par?: Database["public"]["Enums"]["role_app"] | null
          retraits?: Json | null
        }
        Relationships: []
      }
      profil: {
        Row: {
          created_at: string
          id: string
          nom: string | null
          role: Database["public"]["Enums"]["role_app"]
        }
        Insert: {
          created_at?: string
          id: string
          nom?: string | null
          role: Database["public"]["Enums"]["role_app"]
        }
        Update: {
          created_at?: string
          id?: string
          nom?: string | null
          role?: Database["public"]["Enums"]["role_app"]
        }
        Relationships: []
      }
      reception: {
        Row: {
          cmd_id: string | null
          colis_abime: boolean
          created_at: string
          cree_par: Database["public"]["Enums"]["role_app"] | null
          date_reception: string
          ech_colis: Json | null
          ech_eval_le: string | null
          ech_eval_par: Database["public"]["Enums"]["role_app"] | null
          ech_nombre: number | null
          echantillons: boolean
          enregistrement: Json | null
          expediteur: string | null
          fournisseur_id: string | null
          id: string
          lecture: Json | null
          photo_carton: string | null
          photo_etiquette: string | null
          photos_echantillons: string | null
          transporteur: string | null
          version: number
          video: string | null
        }
        Insert: {
          cmd_id?: string | null
          colis_abime?: boolean
          created_at?: string
          cree_par?: Database["public"]["Enums"]["role_app"] | null
          date_reception: string
          ech_colis?: Json | null
          ech_eval_le?: string | null
          ech_eval_par?: Database["public"]["Enums"]["role_app"] | null
          ech_nombre?: number | null
          echantillons?: boolean
          enregistrement?: Json | null
          expediteur?: string | null
          fournisseur_id?: string | null
          id: string
          lecture?: Json | null
          photo_carton?: string | null
          photo_etiquette?: string | null
          photos_echantillons?: string | null
          transporteur?: string | null
          version?: number
          video?: string | null
        }
        Update: {
          cmd_id?: string | null
          colis_abime?: boolean
          created_at?: string
          cree_par?: Database["public"]["Enums"]["role_app"] | null
          date_reception?: string
          ech_colis?: Json | null
          ech_eval_le?: string | null
          ech_eval_par?: Database["public"]["Enums"]["role_app"] | null
          ech_nombre?: number | null
          echantillons?: boolean
          enregistrement?: Json | null
          expediteur?: string | null
          fournisseur_id?: string | null
          id?: string
          lecture?: Json | null
          photo_carton?: string | null
          photo_etiquette?: string | null
          photos_echantillons?: string | null
          transporteur?: string | null
          version?: number
          video?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reception_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reception_fournisseur_id_fkey"
            columns: ["fournisseur_id"]
            isOneToOne: false
            referencedRelation: "fournisseur"
            referencedColumns: ["id"]
          },
        ]
      }
      reference: {
        Row: {
          a_recommander_le: string | null
          coupee_le: string | null
          created_at: string
          dernier_oui_le: string | null
          dernier_oui_seq: number
          derniers_sachets_le: string | null
          emplacement: string | null
          option_small_bud: string | null
          promo: boolean
          ref_cbdoo: string
          relance_ramener_le: string | null
          remise_en_ligne_le: string | null
          rupture_le: string | null
          version: number
        }
        Insert: {
          a_recommander_le?: string | null
          coupee_le?: string | null
          created_at?: string
          dernier_oui_le?: string | null
          dernier_oui_seq?: number
          derniers_sachets_le?: string | null
          emplacement?: string | null
          option_small_bud?: string | null
          promo?: boolean
          ref_cbdoo: string
          relance_ramener_le?: string | null
          remise_en_ligne_le?: string | null
          rupture_le?: string | null
          version?: number
        }
        Update: {
          a_recommander_le?: string | null
          coupee_le?: string | null
          created_at?: string
          dernier_oui_le?: string | null
          dernier_oui_seq?: number
          derniers_sachets_le?: string | null
          emplacement?: string | null
          option_small_bud?: string | null
          promo?: boolean
          ref_cbdoo?: string
          relance_ramener_le?: string | null
          remise_en_ligne_le?: string | null
          rupture_le?: string | null
          version?: number
        }
        Relationships: []
      }
      sachet: {
        Row: {
          batch: string | null
          created_at: string
          emplacement: string | null
          ferme_oui: string | null
          id: string
          imprime_le: string | null
          lieu: string
          ligne_id: string | null
          n: number | null
          plan_id: string | null
          poids_g: number
          qr: string | null
          ref_cbdoo: string | null
          reimpressions: number
          reste_pese: Json | null
          special: string | null
          total: number | null
          version: number
          vide_le: string | null
        }
        Insert: {
          batch?: string | null
          created_at?: string
          emplacement?: string | null
          ferme_oui?: string | null
          id: string
          imprime_le?: string | null
          lieu: string
          ligne_id?: string | null
          n?: number | null
          plan_id?: string | null
          poids_g: number
          qr?: string | null
          ref_cbdoo?: string | null
          reimpressions?: number
          reste_pese?: Json | null
          special?: string | null
          total?: number | null
          version?: number
          vide_le?: string | null
        }
        Update: {
          batch?: string | null
          created_at?: string
          emplacement?: string | null
          ferme_oui?: string | null
          id?: string
          imprime_le?: string | null
          lieu?: string
          ligne_id?: string | null
          n?: number | null
          plan_id?: string | null
          poids_g?: number
          qr?: string | null
          ref_cbdoo?: string | null
          reimpressions?: number
          reste_pese?: Json | null
          special?: string | null
          total?: number | null
          version?: number
          vide_le?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sachet_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: false
            referencedRelation: "ligne"
            referencedColumns: ["id"]
          },
        ]
      }
      tache: {
        Row: {
          cmd_id: string | null
          created_at: string
          date: string | null
          heure: string | null
          id: string
          lien: Json | null
          ligne_id: string | null
          ouverte: boolean
          pour: Database["public"]["Enums"]["role_app"]
          raison: string | null
          reception_id: string | null
          ref: string | null
          retiree_le: string | null
          titre: string
          type: string
        }
        Insert: {
          cmd_id?: string | null
          created_at?: string
          date?: string | null
          heure?: string | null
          id?: string
          lien?: Json | null
          ligne_id?: string | null
          ouverte?: boolean
          pour: Database["public"]["Enums"]["role_app"]
          raison?: string | null
          reception_id?: string | null
          ref?: string | null
          retiree_le?: string | null
          titre: string
          type: string
        }
        Update: {
          cmd_id?: string | null
          created_at?: string
          date?: string | null
          heure?: string | null
          id?: string
          lien?: Json | null
          ligne_id?: string | null
          ouverte?: boolean
          pour?: Database["public"]["Enums"]["role_app"]
          raison?: string | null
          reception_id?: string | null
          ref?: string | null
          retiree_le?: string | null
          titre?: string
          type?: string
        }
        Relationships: []
      }
      vente: {
        Row: {
          box_produit_id: string | null
          created_at: string
          date: string
          etat: string | null
          grammes: number
          id: string
          id_woo: string | null
          num_site: string | null
          ref_cbdoo: string
          variation: number | null
        }
        Insert: {
          box_produit_id?: string | null
          created_at?: string
          date: string
          etat?: string | null
          grammes: number
          id?: string
          id_woo?: string | null
          num_site?: string | null
          ref_cbdoo: string
          variation?: number | null
        }
        Update: {
          box_produit_id?: string | null
          created_at?: string
          date?: string
          etat?: string | null
          grammes?: number
          id?: string
          id_woo?: string | null
          num_site?: string | null
          ref_cbdoo?: string
          variation?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vente_box_produit_id_fkey"
            columns: ["box_produit_id"]
            isOneToOne: false
            referencedRelation: "box_produit"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_stock_ref: {
        Row: {
          box_g: number | null
          local_g: number | null
          ref_cbdoo: string | null
          total_g: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      acteur:
        | "Lukasz"
        | "Karol"
        | "LUMECAV"
        | "Gauthier"
        | "Jay"
        | "Admin"
        | "Automatique"
        | "Simulation"
      niveau_acces: "rien" | "voir" | "modifier"
      role_app: "Lukasz" | "Karol" | "LUMECAV" | "Gauthier" | "Jay" | "Admin"
      statut_commande:
        | "Devis reçu"
        | "Vérifié"
        | "Payé"
        | "Expédié"
        | "Réception en cours"
        | "Clôturée"
        | "Annulée"
      statut_fiche:
        | "Caractéristiques remplies"
        | "Nom validé"
        | "Fiche rédigée"
        | "Photos OK"
        | "En ligne"
        | "Terminé"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Database[Extract<keyof Database, "public">]

export type Tables<
  PublicTableNameOrOptions extends
    | keyof (PublicSchema["Tables"] & PublicSchema["Views"])
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof (Database[PublicTableNameOrOptions["schema"]]["Tables"] &
        Database[PublicTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? (Database[PublicTableNameOrOptions["schema"]]["Tables"] &
      Database[PublicTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : PublicTableNameOrOptions extends keyof (PublicSchema["Tables"] &
        PublicSchema["Views"])
    ? (PublicSchema["Tables"] &
        PublicSchema["Views"])[PublicTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  PublicTableNameOrOptions extends
    | keyof PublicSchema["Tables"]
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema["Tables"]
    ? PublicSchema["Tables"][PublicTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  PublicTableNameOrOptions extends
    | keyof PublicSchema["Tables"]
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema["Tables"]
    ? PublicSchema["Tables"][PublicTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  PublicEnumNameOrOptions extends
    | keyof PublicSchema["Enums"]
    | { schema: keyof Database },
  EnumName extends PublicEnumNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = PublicEnumNameOrOptions extends { schema: keyof Database }
  ? Database[PublicEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : PublicEnumNameOrOptions extends keyof PublicSchema["Enums"]
    ? PublicSchema["Enums"][PublicEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof PublicSchema["CompositeTypes"]
    | { schema: keyof Database },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof Database
  }
    ? keyof Database[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof Database }
  ? Database[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof PublicSchema["CompositeTypes"]
    ? PublicSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

