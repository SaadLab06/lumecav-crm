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
      _compteur: {
        Row: {
          cle: string
          valeur: number
        }
        Insert: {
          cle: string
          valeur?: number
        }
        Update: {
          cle?: string
          valeur?: number
        }
        Relationships: []
      }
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
          {
            foreignKeyName: "avoir_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande_lisible"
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
          seq: number
        }
        Insert: {
          box_produit_id: string
          created_at?: string
          date?: string | null
          id?: string
          lignes?: Json | null
          par?: Database["public"]["Enums"]["role_app"] | null
          seq?: never
        }
        Update: {
          box_produit_id?: string
          created_at?: string
          date?: string | null
          id?: string
          lignes?: Json | null
          par?: Database["public"]["Enums"]["role_app"] | null
          seq?: never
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
          id_woo_verifie: boolean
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
          id_woo_verifie?: boolean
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
          id_woo_verifie?: boolean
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
          {
            foreignKeyName: "fiche_produit_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: true
            referencedRelation: "ligne_lisible"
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
          demarrage: boolean
          ecart_g: number | null
          id: string
          j0_avant: boolean | null
          le_avant: string | null
          mouvements: number[] | null
          qui: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo: string | null
          reponse: string | null
          sachet_id: string | null
          sachets: number | null
          sachets_fermes: string[] | null
          seq_avant: number | null
          small_g: number | null
          trim_g: number | null
        }
        Insert: {
          attendu_g?: number | null
          batch?: string | null
          created_at?: string
          date?: string | null
          demarrage?: boolean
          ecart_g?: number | null
          id?: string
          j0_avant?: boolean | null
          le_avant?: string | null
          mouvements?: number[] | null
          qui?: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo?: string | null
          reponse?: string | null
          sachet_id?: string | null
          sachets?: number | null
          sachets_fermes?: string[] | null
          seq_avant?: number | null
          small_g?: number | null
          trim_g?: number | null
        }
        Update: {
          attendu_g?: number | null
          batch?: string | null
          created_at?: string
          date?: string | null
          demarrage?: boolean
          ecart_g?: number | null
          id?: string
          j0_avant?: boolean | null
          le_avant?: string | null
          mouvements?: number[] | null
          qui?: Database["public"]["Enums"]["role_app"] | null
          ref_cbdoo?: string | null
          reponse?: string | null
          sachet_id?: string | null
          sachets?: number | null
          sachets_fermes?: string[] | null
          seq_avant?: number | null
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
      instruction_expedition: {
        Row: {
          commande: string | null
          created_at: string
          date: string
          id: string
          message: string
        }
        Insert: {
          commande?: string | null
          created_at?: string
          date: string
          id?: string
          message: string
        }
        Update: {
          commande?: string | null
          created_at?: string
          date?: string
          id?: string
          message?: string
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
            foreignKeyName: "ligne_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande_lisible"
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
          auteur: Database["public"]["Enums"]["acteur"]
          commentaire: string | null
          created_at: string
          date: string
          forme: string
          inverse_de: number | null
          ligne_id: string | null
          n: number
          quantite_g: number
          ref_cbdoo: string
          reference: string | null
          sachet_id: string | null
          source: string
          ticket_sav: string | null
          type: string
        }
        Insert: {
          auteur: Database["public"]["Enums"]["acteur"]
          commentaire?: string | null
          created_at?: string
          date: string
          forme: string
          inverse_de?: number | null
          ligne_id?: string | null
          n?: never
          quantite_g: number
          ref_cbdoo: string
          reference?: string | null
          sachet_id?: string | null
          source: string
          ticket_sav?: string | null
          type: string
        }
        Update: {
          auteur?: Database["public"]["Enums"]["acteur"]
          commentaire?: string | null
          created_at?: string
          date?: string
          forme?: string
          inverse_de?: number | null
          ligne_id?: string | null
          n?: never
          quantite_g?: number
          ref_cbdoo?: string
          reference?: string | null
          sachet_id?: string | null
          source?: string
          ticket_sav?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "mouvement_inverse_de_fkey"
            columns: ["inverse_de"]
            isOneToOne: true
            referencedRelation: "mouvement"
            referencedColumns: ["n"]
          },
          {
            foreignKeyName: "mouvement_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: false
            referencedRelation: "ligne"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mouvement_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: false
            referencedRelation: "ligne_lisible"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mouvement_sachet_id_fkey"
            columns: ["sachet_id"]
            isOneToOne: false
            referencedRelation: "sachet"
            referencedColumns: ["id"]
          },
        ]
      }
      mouvement_v58: {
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
            foreignKeyName: "mouvement_v58_sachet_id_fkey"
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
          abandonne_le: string | null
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
          reserve_jusqu_a: string | null
          sent_at: string | null
          slack_ts: string | null
          tache_titre: string | null
          tache_type: string | null
          tentatives: number
          titre: string | null
        }
        Insert: {
          abandonne_le?: string | null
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
          reserve_jusqu_a?: string | null
          sent_at?: string | null
          slack_ts?: string | null
          tache_titre?: string | null
          tache_type?: string | null
          tentatives?: number
          titre?: string | null
        }
        Update: {
          abandonne_le?: string | null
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
          reserve_jusqu_a?: string | null
          sent_at?: string | null
          slack_ts?: string | null
          tache_titre?: string | null
          tache_type?: string | null
          tentatives?: number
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
            foreignKeyName: "reception_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande_lisible"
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
      reception_seq: {
        Row: {
          annee: number
          n: number
        }
        Insert: {
          annee: number
          n?: number
        }
        Update: {
          annee?: number
          n?: number
        }
        Relationships: []
      }
      reference: {
        Row: {
          a_recommander_le: string | null
          coupee_le: string | null
          created_at: string
          dernier_oui_j0: boolean
          dernier_oui_le: string | null
          dernier_oui_seq: number
          derniers_sachets_le: string | null
          emplacement: string | null
          id_woo: string | null
          option_small_bud: string | null
          promo: boolean
          ref_cbdoo: string
          relance_ramener_le: string | null
          remise_en_ligne_le: string | null
          rupture_le: string | null
          taux_recommande: number | null
          version: number
        }
        Insert: {
          a_recommander_le?: string | null
          coupee_le?: string | null
          created_at?: string
          dernier_oui_j0?: boolean
          dernier_oui_le?: string | null
          dernier_oui_seq?: number
          derniers_sachets_le?: string | null
          emplacement?: string | null
          id_woo?: string | null
          option_small_bud?: string | null
          promo?: boolean
          ref_cbdoo: string
          relance_ramener_le?: string | null
          remise_en_ligne_le?: string | null
          rupture_le?: string | null
          taux_recommande?: number | null
          version?: number
        }
        Update: {
          a_recommander_le?: string | null
          coupee_le?: string | null
          created_at?: string
          dernier_oui_j0?: boolean
          dernier_oui_le?: string | null
          dernier_oui_seq?: number
          derniers_sachets_le?: string | null
          emplacement?: string | null
          id_woo?: string | null
          option_small_bud?: string | null
          promo?: boolean
          ref_cbdoo?: string
          relance_ramener_le?: string | null
          remise_en_ligne_le?: string | null
          rupture_le?: string | null
          taux_recommande?: number | null
          version?: number
        }
        Relationships: []
      }
      retour_attendu: {
        Row: {
          commande: string
          date: string
          par: Database["public"]["Enums"]["acteur"] | null
        }
        Insert: {
          commande: string
          date: string
          par?: Database["public"]["Enums"]["acteur"] | null
        }
        Update: {
          commande?: string
          date?: string
          par?: Database["public"]["Enums"]["acteur"] | null
        }
        Relationships: []
      }
      retour_client: {
        Row: {
          commande: string
          created_at: string
          date: string
          id: string
          lignes: Json
          par: Database["public"]["Enums"]["acteur"] | null
        }
        Insert: {
          commande: string
          created_at?: string
          date: string
          id?: string
          lignes: Json
          par?: Database["public"]["Enums"]["acteur"] | null
        }
        Update: {
          commande?: string
          created_at?: string
          date?: string
          id?: string
          lignes?: Json
          par?: Database["public"]["Enums"]["acteur"] | null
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
          local_le: string | null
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
          local_le?: string | null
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
          local_le?: string | null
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
          {
            foreignKeyName: "sachet_ligne_id_fkey"
            columns: ["ligne_id"]
            isOneToOne: false
            referencedRelation: "ligne_lisible"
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
      vente_exportee: {
        Row: {
          box_produit_id: string | null
          commande: string
          created_at: string
          date: string
          id: string
          id_woo: string
          option: string | null
          quantite: number
          ref_cbdoo: string | null
          statut: string
          variation_g: number | null
        }
        Insert: {
          box_produit_id?: string | null
          commande: string
          created_at?: string
          date: string
          id?: string
          id_woo: string
          option?: string | null
          quantite?: number
          ref_cbdoo?: string | null
          statut: string
          variation_g?: number | null
        }
        Update: {
          box_produit_id?: string | null
          commande?: string
          created_at?: string
          date?: string
          id?: string
          id_woo?: string
          option?: string | null
          quantite?: number
          ref_cbdoo?: string | null
          statut?: string
          variation_g?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vente_exportee_box_produit_id_fkey"
            columns: ["box_produit_id"]
            isOneToOne: false
            referencedRelation: "box_produit"
            referencedColumns: ["id"]
          },
        ]
      }
      vente_v58: {
        Row: {
          box_produit_id: string | null
          created_at: string
          date: string
          etat: string | null
          grammes: number
          id: string
          id_woo: string | null
          num_site: string | null
          option_vente: string | null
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
          option_vente?: string | null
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
          option_vente?: string | null
          ref_cbdoo?: string
          variation?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vente_v58_box_produit_id_fkey"
            columns: ["box_produit_id"]
            isOneToOne: false
            referencedRelation: "box_produit"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      avoir_lisible: {
        Row: {
          ajoute_par: Database["public"]["Enums"]["role_app"] | null
          cmd_id: string | null
          created_at: string | null
          date: string | null
          fichier: string | null
          id: string | null
          montant: number | null
          motif: string | null
        }
        Insert: {
          ajoute_par?: never
          cmd_id?: string | null
          created_at?: never
          date?: never
          fichier?: never
          id?: string | null
          montant?: never
          motif?: string | null
        }
        Update: {
          ajoute_par?: never
          cmd_id?: string | null
          created_at?: never
          date?: never
          fichier?: never
          id?: string | null
          montant?: never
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
          {
            foreignKeyName: "avoir_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande_lisible"
            referencedColumns: ["id"]
          },
        ]
      }
      commande_lisible: {
        Row: {
          annulee_le: string | null
          cases: Json | null
          comparaisons: Json | null
          created_at: string | null
          cree_par: Database["public"]["Enums"]["role_app"] | null
          date_cloture: string | null
          date_creation: string | null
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
          fournisseur_valide: boolean | null
          iban_lu: string | null
          id: string | null
          illisible: boolean | null
          lignes_validees: boolean | null
          livraison_attendue: string | null
          mode: string | null
          montant: number | null
          paye_par: Database["public"]["Enums"]["role_app"] | null
          preuve_virement: string | null
          probleme: Json | null
          statut: Database["public"]["Enums"]["statut_commande"] | null
          tracking: string | null
          tracking_capture: string | null
          verifie_le: string | null
          verifie_par: Database["public"]["Enums"]["role_app"] | null
          version: number | null
        }
        Insert: {
          annulee_le?: never
          cases?: never
          comparaisons?: never
          created_at?: never
          cree_par?: never
          date_cloture?: never
          date_creation?: never
          date_facture?: never
          date_paiement?: never
          date_reception?: never
          devis_fichier?: never
          double_check?: string | null
          expedie_le?: never
          expedie_par?: never
          facture_fichier?: never
          facture_presente?: string | null
          fournisseur_id?: string | null
          fournisseur_lu?: string | null
          fournisseur_valide?: boolean | null
          iban_lu?: never
          id?: string | null
          illisible?: boolean | null
          lignes_validees?: boolean | null
          livraison_attendue?: never
          mode?: string | null
          montant?: never
          paye_par?: never
          preuve_virement?: never
          probleme?: never
          statut?: Database["public"]["Enums"]["statut_commande"] | null
          tracking?: never
          tracking_capture?: never
          verifie_le?: never
          verifie_par?: never
          version?: number | null
        }
        Update: {
          annulee_le?: never
          cases?: never
          comparaisons?: never
          created_at?: never
          cree_par?: never
          date_cloture?: never
          date_creation?: never
          date_facture?: never
          date_paiement?: never
          date_reception?: never
          devis_fichier?: never
          double_check?: string | null
          expedie_le?: never
          expedie_par?: never
          facture_fichier?: never
          facture_presente?: string | null
          fournisseur_id?: string | null
          fournisseur_lu?: string | null
          fournisseur_valide?: boolean | null
          iban_lu?: never
          id?: string | null
          illisible?: boolean | null
          lignes_validees?: boolean | null
          livraison_attendue?: never
          mode?: string | null
          montant?: never
          paye_par?: never
          preuve_virement?: never
          probleme?: never
          statut?: Database["public"]["Enums"]["statut_commande"] | null
          tracking?: never
          tracking_capture?: never
          verifie_le?: never
          verifie_par?: never
          version?: number | null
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
      ligne_lisible: {
        Row: {
          analyse: string | null
          analyse_fichier: string | null
          attend_nom: boolean | null
          batch: string | null
          caracteristiques: Json | null
          carton_de_cote: boolean | null
          categorie: string | null
          checklist: Json | null
          cmd_id: string | null
          commentaire: string | null
          commentaire_lukasz: string | null
          controle_le: string | null
          created_at: string | null
          date_creation_ligne: string | null
          double_check: string | null
          etiquettes_imprimees: string | null
          etiquettes_recollees: string | null
          etiquettes_recoller: boolean | null
          etiquettes_sans_ref: boolean | null
          facture_presente: string | null
          grammage_sachet: number | null
          id: string | null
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
          ref_fournisseur: string | null
          repartition: Json | null
          sachets_com: string | null
          sachets_diff: string | null
          sachets_etiquetes: string | null
          trouve: Json | null
          type_produit: string | null
          version: number | null
        }
        Insert: {
          analyse?: string | null
          analyse_fichier?: never
          attend_nom?: boolean | null
          batch?: string | null
          caracteristiques?: never
          carton_de_cote?: boolean | null
          categorie?: string | null
          checklist?: never
          cmd_id?: string | null
          commentaire?: string | null
          commentaire_lukasz?: string | null
          controle_le?: never
          created_at?: never
          date_creation_ligne?: never
          double_check?: string | null
          etiquettes_imprimees?: never
          etiquettes_recollees?: never
          etiquettes_recoller?: boolean | null
          etiquettes_sans_ref?: boolean | null
          facture_presente?: string | null
          grammage_sachet?: number | null
          id?: string | null
          litige_tranche_le?: never
          motifs?: string[] | null
          nom_propose_date?: never
          nom_propose_id?: string | null
          nouveau?: string | null
          pesee_rec_id?: string | null
          photo_produit?: never
          presence?: string | null
          pret_a_produire?: string | null
          prix_achat_g?: never
          quantite_kg?: number | null
          quantite_manquante_kg?: number | null
          quantite_recue_kg?: number | null
          ref_cbdoo?: string | null
          ref_fournisseur?: string | null
          repartition?: never
          sachets_com?: string | null
          sachets_diff?: string | null
          sachets_etiquetes?: never
          trouve?: never
          type_produit?: string | null
          version?: number | null
        }
        Update: {
          analyse?: string | null
          analyse_fichier?: never
          attend_nom?: boolean | null
          batch?: string | null
          caracteristiques?: never
          carton_de_cote?: boolean | null
          categorie?: string | null
          checklist?: never
          cmd_id?: string | null
          commentaire?: string | null
          commentaire_lukasz?: string | null
          controle_le?: never
          created_at?: never
          date_creation_ligne?: never
          double_check?: string | null
          etiquettes_imprimees?: never
          etiquettes_recollees?: never
          etiquettes_recoller?: boolean | null
          etiquettes_sans_ref?: boolean | null
          facture_presente?: string | null
          grammage_sachet?: number | null
          id?: string | null
          litige_tranche_le?: never
          motifs?: string[] | null
          nom_propose_date?: never
          nom_propose_id?: string | null
          nouveau?: string | null
          pesee_rec_id?: string | null
          photo_produit?: never
          presence?: string | null
          pret_a_produire?: string | null
          prix_achat_g?: never
          quantite_kg?: number | null
          quantite_manquante_kg?: number | null
          quantite_recue_kg?: number | null
          ref_cbdoo?: string | null
          ref_fournisseur?: string | null
          repartition?: never
          sachets_com?: string | null
          sachets_diff?: string | null
          sachets_etiquetes?: never
          trouve?: never
          type_produit?: string | null
          version?: number | null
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
            foreignKeyName: "ligne_cmd_id_fkey"
            columns: ["cmd_id"]
            isOneToOne: false
            referencedRelation: "commande_lisible"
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
      v_reachat: {
        Row: {
          a_racheter_g: number | null
          categorie: string | null
          mois_restants: number | null
          necessaire_g: number | null
          physique_g: number | null
          ref_cbdoo: string | null
          taux_recommande: number | null
          transit_g: number | null
          vendus_mois_g: number | null
        }
        Relationships: []
      }
      v_stock: {
        Row: {
          a_ramener: boolean | null
          a_recommander: boolean | null
          a_risque: boolean | null
          batches: string[] | null
          box_g: number | null
          categorie: string | null
          dernier_oui_j0: boolean | null
          dernier_oui_le: string | null
          derniers_sachets: boolean | null
          ecart_g: number | null
          en_rupture: boolean | null
          forme: string | null
          id_woo: string | null
          jours_restants: number | null
          local_g: number | null
          nb_box: number | null
          nb_local: number | null
          nb_vide: number | null
          option_small_bud: string | null
          physique_g: number | null
          ref_cbdoo: string | null
          rupture_estimee_le: string | null
          rupture_le: string | null
          small_bud_g: number | null
          sorties_depuis_oui_g: number | null
          theorique_g: number | null
          trim_g: number | null
          vendables_g: number | null
          vitesse_g_jour: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      aujourd_hui: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      b1_creer: {
        Args: {
          p_mode: string
          p_devis_fichier: string
          p_facture_fichier: string
          p_fournisseur_lu: string
          p_montant: number
          p_iban_lu: string
          p_date_facture: string
          p_illisible: boolean
          p_lignes: Json
          p_aujourdhui?: string
        }
        Returns: string
      }
      b1_creer_impl: {
        Args: {
          p_mode: string
          p_devis_fichier: string
          p_facture_fichier: string
          p_fournisseur_lu: string
          p_montant: number
          p_iban_lu: string
          p_date_facture: string
          p_illisible: boolean
          p_lignes: Json
          p_aujourdhui: string
        }
        Returns: string
      }
      b2_fournisseur: {
        Args: {
          p_cmd_id: string
          p_fournisseur_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      b3_valider_lignes: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_annuler: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_avoir: {
        Args: {
          p_cmd_id: string
          p_fichier: string
          p_montant: number
          p_motif: string
          p_date: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_cocher: {
        Args: {
          p_cmd_id: string
          p_cle: string
          p_val: boolean
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_corriger_expedition: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_corriger_fournisseur: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_corriger_lignes: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_corriger_paiement: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_corriger_verif: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_date_facture_manuelle: {
        Args: {
          p_cmd_id: string
          p_date: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_debloquer: {
        Args: {
          p_cmd_id: string
          p_corrige: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_expedier: {
        Args: {
          p_cmd_id: string
          p_tracking: string
          p_tracking_capture: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_facture: {
        Args: {
          p_cmd_id: string
          p_variante: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_facture_lue: {
        Args: {
          p_cmd_id: string
          p_fichier: string
          p_date: string
          p_lignes: Json
          p_illisible?: boolean
        }
        Returns: undefined
      }
      c_ligne_corriger: {
        Args: {
          p_ligne_id: string
          p_champ: string
          p_valeur: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_pas_recu: {
        Args: {
          p_ligne_id: string
        }
        Returns: string
      }
      c_payer: {
        Args: {
          p_cmd_id: string
          p_date_paiement: string
          p_preuve_virement: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_signaler: {
        Args: {
          p_cmd_id: string
          p_case_en_cause: string
          p_commentaire: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      c_verifie: {
        Args: {
          p_cmd_id: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      comptes_etat: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          role: Database["public"]["Enums"]["role_app"]
          nom: string
          email: string
          derniere_connexion: string
          facteurs: number
          dernier_facteur: string
          obligatoire: boolean
          mdp_a_changer: boolean
        }[]
      }
      d_creer_fournisseur: {
        Args: {
          p_nom: string
          p_iban: string
          p_tel: string
          p_commentaire: string
          p_aujourdhui?: string
        }
        Returns: string
      }
      d_modifier_fournisseur: {
        Args: {
          p_id: string
          p_nom: string
          p_iban: string
          p_tel: string
          p_commentaire: string
          p_aujourdhui?: string
        }
        Returns: undefined
      }
      ech_evaluer: {
        Args: {
          p_reception_id: string
          p_lignes: Json
        }
        Returns: undefined
      }
      f_aucune_commande: {
        Args: {
          p_reception_id: string
        }
        Returns: undefined
      }
      f_aucune_commande_corriger: {
        Args: {
          p_reception_id: string
        }
        Returns: undefined
      }
      f_colis_abime: {
        Args: {
          p_reception_id: string
          p_abime: boolean
          p_photo_carton?: string
        }
        Returns: undefined
      }
      f_ech_nombre: {
        Args: {
          p_reception_id: string
          p_nombre: number
        }
        Returns: undefined
      }
      f_nouvelle: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      f_photo_etiquette: {
        Args: {
          p_reception_id: string
          p_photo: string
          p_lecture: string
          p_expediteur?: string
          p_transporteur?: string
        }
        Returns: undefined
      }
      f_photos_ech: {
        Args: {
          p_reception_id: string
          p_photo: string
        }
        Returns: undefined
      }
      f_retour_client: {
        Args: {
          p_commande: string
          p_lignes: Json
        }
        Returns: undefined
      }
      f_video: {
        Args: {
          p_reception_id: string
          p_demarrer: boolean
        }
        Returns: undefined
      }
      f_video_fichier: {
        Args: {
          p_reception_id: string
          p_chemin: string
        }
        Returns: undefined
      }
      g_analyse: {
        Args: {
          p_ligne_id: string
          p_valeur: string
        }
        Returns: undefined
      }
      g_analyse_fichier: {
        Args: {
          p_ligne_id: string
          p_fichier: string
        }
        Returns: undefined
      }
      g_ech: {
        Args: {
          p_reception_id: string
          p_oui: boolean
        }
        Returns: undefined
      }
      g_ech_nombre: {
        Args: {
          p_reception_id: string
          p_nombre: number
        }
        Returns: undefined
      }
      g_ech_photo: {
        Args: {
          p_reception_id: string
          p_photo: string
        }
        Returns: undefined
      }
      g_presence: {
        Args: {
          p_ligne_id: string
          p_valeur: string
        }
        Returns: undefined
      }
      h_caracteristiques: {
        Args: {
          p_ligne_id: string
          p_caracteristiques: Json
        }
        Returns: undefined
      }
      h_checklist: {
        Args: {
          p_ligne_id: string
          p_reponses: Json
          p_correction?: boolean
        }
        Returns: undefined
      }
      h_commentaire: {
        Args: {
          p_ligne_id: string
          p_commentaire: string
        }
        Returns: undefined
      }
      h_corriger_controle: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      h_grammage: {
        Args: {
          p_ligne_id: string
          p_grammage: number
        }
        Returns: undefined
      }
      h_pesee: {
        Args: {
          p_ligne_id: string
          p_reception_id: string
          p_quantite_kg: number
          p_correction?: boolean
        }
        Returns: undefined
      }
      h_photo: {
        Args: {
          p_ligne_id: string
          p_photo: string
        }
        Returns: undefined
      }
      h_proposer_nom: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      h_sachets: {
        Args: {
          p_ligne_id: string
          p_diff: string
          p_commentaire?: string
          p_correction?: boolean
        }
        Returns: undefined
      }
      h_valider_controle: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      horloge_reelle: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      i_corriger: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      i_trancher: {
        Args: {
          p_ligne_id: string
          p_decision: string
          p_commentaire?: string
        }
        Returns: undefined
      }
      j_attendre_nom: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      j_etiquettes_collees: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      j_imprimer: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      j_recolle_faite: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      j_reimprimer: {
        Args: {
          p_sachet_id?: string
          p_ligne_id?: string
        }
        Returns: undefined
      }
      jour_suivant: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      jour_suivant_impl: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      k_controle2: {
        Args: {
          p_ligne_id: string
          p_points: string[]
          p_date?: string
          p_verifie?: boolean
          p_raison?: string
          p_acteur?: string
          p_non_verifies?: string[]
        }
        Returns: Json
      }
      k_corriger_fiche: {
        Args: {
          p_ligne_id: string
          p_cible: Database["public"]["Enums"]["statut_fiche"]
        }
        Returns: undefined
      }
      k_corriger_prix_proposes: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      k_corriger_prix_valides: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      k_en_ligne: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      k_fiche_redigee: {
        Args: {
          p_ligne_id: string
          p_lien_wp: string
          p_id_woo: string
          p_id_verifie?: boolean
        }
        Returns: undefined
      }
      k_id_woo_retrouve: {
        Args: {
          p_ligne_id: string
          p_id_woo: string
        }
        Returns: undefined
      }
      k_lien_modifier: {
        Args: {
          p_ligne_id: string
          p_lien_wp: string
          p_id_woo: string
          p_id_verifie?: boolean
        }
        Returns: undefined
      }
      k_nom_valide: {
        Args: {
          p_ligne_id: string
          p_ref_cbdoo: string
        }
        Returns: undefined
      }
      k_photos_ok: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      k_proposer_prix: {
        Args: {
          p_ligne_id: string
          p_prix: Json
        }
        Returns: undefined
      }
      k_termine: {
        Args: {
          p_ligne_id: string
        }
        Returns: undefined
      }
      k_valider_prix: {
        Args: {
          p_ligne_id: string
          p_prix: Json
        }
        Returns: undefined
      }
      k_verif_ia: {
        Args: {
          p_ligne_id: string
          p_points: string[]
          p_date?: string
          p_verifie?: boolean
          p_raison?: string
          p_acteur?: string
          p_non_verifies?: string[]
        }
        Returns: Json
      }
      l_couper_variete: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_couper_variete_impl: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_emplacement: {
        Args: {
          p_ref: string
          p_emplacement: string
        }
        Returns: undefined
      }
      l_id_woo: {
        Args: {
          p_ref: string
          p_id_woo: string
        }
        Returns: number
      }
      l_option_small_bud_creee: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_option_small_bud_creee_impl: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_plan_box: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      l_plan_box_impl: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      l_remettre_en_ligne: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_remettre_en_ligne_impl: {
        Args: {
          p_ref: string
        }
        Returns: undefined
      }
      l_repartition: {
        Args: {
          p_ligne_id: string
          p_local: number
        }
        Returns: undefined
      }
      l_sac_entame: {
        Args: {
          p_ref: string
          p_poids: number
          p_sachet_id: string
        }
        Returns: undefined
      }
      l_taux_recommande: {
        Args: {
          p_ref: string
          p_taux: number
        }
        Returns: undefined
      }
      m_annuler_dernier: {
        Args: {
          p_sachet_id: string
        }
        Returns: undefined
      }
      m_annuler_retour: {
        Args: {
          p_code: string
          p_sachet_id: string
        }
        Returns: undefined
      }
      m_corriger_dernier_oui: {
        Args: {
          p_sachet_id: string
        }
        Returns: Json
      }
      m_corriger_dernier_oui_impl: {
        Args: {
          p_sachet_id: string
        }
        Returns: undefined
      }
      m_repondre_non: {
        Args: {
          p_sachet_id: string
        }
        Returns: undefined
      }
      m_repondre_non_impl: {
        Args: {
          p_sachet_id: string
        }
        Returns: undefined
      }
      m_repondre_oui: {
        Args: {
          p_sachet_id: string
          p_small: number
          p_trim: number
        }
        Returns: undefined
      }
      m_repondre_oui_impl: {
        Args: {
          p_sachet_id: string
          p_small: number
          p_trim: number
        }
        Returns: undefined
      }
      m_retours_box: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: number
          le: string
          heure: string
          qui: string
          sachet_id: string
          ref_cbdoo: string
          batch: string
          emplacement_box: string
          lieu: string
          annule_le: string
          annule_qui: string
        }[]
      }
      m_scan_local: {
        Args: {
          p_sachet_id: string
        }
        Returns: Json
      }
      m_scan_vide: {
        Args: {
          p_sachet_id: string
        }
        Returns: Json
      }
      mfa_journal: {
        Args: {
          p_quoi: string
        }
        Returns: undefined
      }
      mon_compte_etat: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      mot_de_passe_change: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      n_ajouter_mouvement: {
        Args: {
          p_ref: string
          p_forme: string
          p_grammes: number
          p_commentaire: string
        }
        Returns: number
      }
      n_annoncer_retour: {
        Args: {
          p_commande: string
        }
        Returns: undefined
      }
      n_sav: {
        Args: {
          p_type: string
          p_ref: string
          p_grammes: number
          p_reference: string
          p_forme?: string
          p_ticket?: string
        }
        Returns: number
      }
      notif_marquer: {
        Args: {
          p_id: string
          p_ok: boolean
          p_ts?: string
          p_channel?: string
          p_erreur?: string
        }
        Returns: string
      }
      notif_reserver: {
        Args: {
          p_max?: number
        }
        Returns: {
          id: string
          channel: string
          texte: string
          thread_ts: string
          racine: boolean
        }[]
      }
      o_ajouter_nom: {
        Args: {
          p_nom: string
          p_origine: string
        }
        Returns: string
      }
      o_choisir: {
        Args: {
          p_ligne_id: string
          p_nom_id: string
        }
        Returns: undefined
      }
      o_proposer: {
        Args: {
          p_ligne_id: string
          p_nom: string
        }
        Returns: undefined
      }
      o_retirer_nom: {
        Args: {
          p_nom_id: string
        }
        Returns: undefined
      }
      p_box_id_woo: {
        Args: {
          p_box_id: string
          p_id_woo: string
        }
        Returns: undefined
      }
      p_composition: {
        Args: {
          p_box_id: string
          p_lignes: Json
        }
        Returns: undefined
      }
      p_composition_impl: {
        Args: {
          p_box_id: string
          p_lignes: Json
        }
        Returns: undefined
      }
      p_creer_box: {
        Args: {
          p_id_woo: string
          p_nom: string
        }
        Returns: string
      }
      p_creer_box_impl: {
        Args: {
          p_id_woo: string
          p_nom: string
        }
        Returns: string
      }
      peut_modifier_ecran: {
        Args: {
          p_ecran: string
        }
        Returns: boolean
      }
      peut_voir_ecran: {
        Args: {
          p_ecran: string
        }
        Returns: boolean
      }
      q_tache_fait: {
        Args: {
          p_tache_id: string
        }
        Returns: undefined
      }
      q_tache_fait_impl: {
        Args: {
          p_tache_id: string
        }
        Returns: undefined
      }
      reception_action_log: {
        Args: {
          p_action: string
          p_scope_type: string
          p_scope_id: string
          p_scope_version: number
          p_inverse: Json
          p_externe?: string
        }
        Returns: undefined
      }
      reception_jl: {
        Args: {
          p_objet: string
          p_quoi: string
          p_ancienne: string
          p_nouvelle: string
          p_col: string
          p_qui?: Database["public"]["Enums"]["acteur"]
          p_cmd_id?: string
          p_reception_id?: string
          p_ligne_id?: string
        }
        Returns: undefined
      }
      reception_next_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      relier: {
        Args: {
          p_reception_id: string
          p_cmd_id: string
        }
        Returns: undefined
      }
      relier_corriger: {
        Args: {
          p_reception_id: string
        }
        Returns: undefined
      }
      retour: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      retour_etat: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      s_acces: {
        Args: {
          p_ecran: string
          p_role: Database["public"]["Enums"]["role_app"]
          p_niveau: Database["public"]["Enums"]["niveau_acces"]
        }
        Returns: undefined
      }
      s_acces_impl: {
        Args: {
          p_ecran: string
          p_role: Database["public"]["Enums"]["role_app"]
          p_niveau: Database["public"]["Enums"]["niveau_acces"]
        }
        Returns: undefined
      }
      s_compte_cible: {
        Args: {
          p_id: string
          p_action: string
        }
        Returns: string
      }
      s_compte_exiger_mdp: {
        Args: {
          p_id: string
        }
        Returns: undefined
      }
      s_compte_journal: {
        Args: {
          p_id: string
          p_action: string
        }
        Returns: undefined
      }
      slack_etat: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      veille_alertes: {
        Args: Record<PropertyKey, never>
        Returns: {
          cle: string
          etat: string
          titre: string
          detail: string
          depuis: string
          maj_le: string
        }[]
      }
      vente_export: {
        Args: {
          p_commande: string
          p_lignes: Json
        }
        Returns: Json
      }
      vente_export_lot: {
        Args: {
          p_commandes: Json
        }
        Returns: Json
      }
      verifier_cloture: {
        Args: {
          p_cmd_id: string
        }
        Returns: undefined
      }
      verifier_cloture_client: {
        Args: {
          p_cmd_id: string
        }
        Returns: undefined
      }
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

